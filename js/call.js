import { ICE_SERVERS } from './config.js';
import { renderAvatar } from './auth.js';

export class CallManager {
  constructor({ supabase, getMyProfile, getPeerById, onToast }) {
    this.supabase = supabase;
    this.getMyProfile = getMyProfile;
    this.getPeerById = getPeerById;
    this.onToast = onToast;

    this.pc = null;
    this.localStream = null;
    this.remoteStream = null;
    this.activeCallId = null;
    this.activePeer = null;
    this.activeCallType = 'audio';
    this.pendingOffer = null;
    this.pendingCandidates = [];
    this.micMuted = false;
    this.camMuted = false;
    this.timerInterval = null;
    this.callStartedAt = null;
    this.ringtoneTimer = null;
    this.audioCtx = null;

    this.els = {
      incomingModal: document.getElementById('incoming-call-modal'),
      incomingAvatar: document.getElementById('incoming-caller-avatar'),
      incomingName: document.getElementById('incoming-caller-name'),
      incomingLabel: document.getElementById('incoming-call-label'),
      acceptBtn: document.getElementById('accept-call-btn'),
      rejectBtn: document.getElementById('reject-call-btn'),

      overlay: document.getElementById('call-overlay'),
      remoteVideo: document.getElementById('remote-video'),
      remoteAudio: document.getElementById('remote-audio'),
      localVideo: document.getElementById('local-video'),
      audioPlaceholder: document.getElementById('audio-call-placeholder'),
      activeAvatar: document.getElementById('active-call-avatar'),
      activeName: document.getElementById('active-call-name'),
      activeStatus: document.getElementById('active-call-status'),
      activeTimer: document.getElementById('active-call-timer'),
      videoHud: document.getElementById('video-call-hud'),
      videoName: document.getElementById('video-call-name'),
      videoTimer: document.getElementById('video-call-timer'),

      toggleMicBtn: document.getElementById('toggle-mic-btn'),
      toggleCamBtn: document.getElementById('toggle-cam-btn'),
      endCallBtn: document.getElementById('end-call-btn')
    };

    this.bindUI();
  }

  bindUI() {
    this.els.acceptBtn?.addEventListener('click', () => this.acceptIncomingCall());
    this.els.rejectBtn?.addEventListener('click', () => this.rejectIncomingCall());
    this.els.toggleMicBtn?.addEventListener('click', () => this.toggleMic());
    this.els.toggleCamBtn?.addEventListener('click', () => this.toggleCamera());
    this.els.endCallBtn?.addEventListener('click', () => this.endCall(true));
  }

  isBusy() {
    return Boolean(this.activeCallId || this.pendingOffer);
  }

  async sendSignal({ callId, calleeId, callType, signalType, payload = {} }) {
    const me = this.getMyProfile();
    if (!me) return;
    const { error } = await this.supabase.from('call_signals').insert({
      call_id: callId,
      caller_id: me.id,
      callee_id: calleeId,
      call_type: callType,
      signal_type: signalType,
      payload
    });
    if (error) {
      throw new Error('خطا در ارسال سیگنال تماس. لطفاً اتصال شبکه را بررسی کنید.');
    }
  }

  async acquireMedia(callType) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('مرورگر شما از تماس صوتی/تصویری پشتیبانی نمی‌کند یا صفحه روی HTTPS نیست.');
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === 'video' ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } : false
      });
    } catch (err) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        throw new Error('دسترسی به میکروفون یا دوربین توسط مرورگر رد شد.');
      }
      if (err.name === 'NotFoundError') {
        throw new Error('میکروفون یا دوربین روی این دستگاه یافت نشد.');
      }
      throw new Error('امکان دسترسی به میکروفون یا دوربین وجود ندارد.');
    }
  }

  createPeerConnection(callId, peerId, callType) {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

    this.remoteStream = new MediaStream();
    this.els.remoteVideo.srcObject = this.remoteStream;
    this.els.remoteAudio.srcObject = this.remoteStream;

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => {
        this.remoteStream.addTrack(track);
      });
      this.els.remoteAudio.play().catch(() => {});
      if (callType === 'video') {
        this.els.remoteVideo.play().catch(() => {});
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal({
          callId,
          calleeId: peerId,
          callType,
          signalType: 'ice-candidate',
          payload: { candidate: event.candidate.toJSON() }
        }).catch(() => {});
      }
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        this.els.activeStatus.textContent = 'متصل شد';
        this.startTimer();
      } else if (state === 'disconnected' || state === 'failed') {
        this.onToast('ارتباط تماس به دلیل خطای شبکه قطع شد.', 'error');
        this.cleanupCall();
      }
    };

    return pc;
  }

  async startCall(peer, callType = 'audio') {
    if (!peer) return;
    if (this.isBusy()) {
      this.onToast('در حال حاضر تماس دیگری فعال است.', 'warning');
      return;
    }
    if (!navigator.onLine) {
      this.onToast('اتصال اینترنت قطع است. امکان برقراری تماس وجود ندارد.', 'error');
      return;
    }

    try {
      this.localStream = await this.acquireMedia(callType);
      this.activeCallId = crypto.randomUUID();
      this.activePeer = peer;
      this.activeCallType = callType;
      this.pendingCandidates = [];
      this.micMuted = false;
      this.camMuted = false;

      this.showActiveOverlay(peer, callType, 'در حال زنگ خوردن...');
      this.pc = this.createPeerConnection(this.activeCallId, peer.id, callType);

      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);

      await this.sendSignal({
        callId: this.activeCallId,
        calleeId: peer.id,
        callType,
        signalType: 'offer',
        payload: { sdp: offer }
      });
    } catch (err) {
      this.onToast(err.message || 'خطا در شروع تماس.', 'error');
      this.cleanupCall();
    }
  }

  async handleIncomingSignal(signal) {
    const me = this.getMyProfile();
    if (!me || signal.callee_id !== me.id) return;

    const { call_id: callId, caller_id: callerId, call_type: callType, signal_type: type, payload } = signal;

    if (type === 'offer') {
      if (this.isBusy()) {
        await this.sendSignal({
          callId,
          calleeId: callerId,
          callType,
          signalType: 'busy'
        }).catch(() => {});
        return;
      }

      const peer = this.getPeerById(callerId) || {
        id: callerId,
        display_name: 'مخاطب',
        username: ''
      };

      this.pendingOffer = { callId, peer, callType, sdp: payload?.sdp };
      this.pendingCandidates = [];

      renderAvatar(this.els.incomingAvatar, peer);
      this.els.incomingName.textContent = peer.display_name || peer.username;
      this.els.incomingLabel.textContent =
        callType === 'video' ? 'تماس تصویری ورودی...' : 'تماس صوتی ورودی...';
      this.els.incomingModal.classList.remove('hidden');
      this.startRingtone();
      return;
    }

    if (type === 'answer') {
      if (this.pc && this.activeCallId === callId && payload?.sdp) {
        try {
          await this.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          await this.flushPendingCandidates();
        } catch {
          this.onToast('خطا در برقراری ارتباط WebRTC.', 'error');
          this.cleanupCall();
        }
      }
      return;
    }

    if (type === 'ice-candidate') {
      const candidate = payload?.candidate;
      if (!candidate) return;
      const isMatchingActive = this.activeCallId === callId;
      const isMatchingPending = this.pendingOffer && this.pendingOffer.callId === callId;
      if (!isMatchingActive && !isMatchingPending) return;

      if (this.pc && this.pc.remoteDescription) {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else {
        this.pendingCandidates.push(candidate);
      }
      return;
    }

    if (type === 'reject') {
      if (this.activeCallId === callId) {
        this.onToast('تماس توسط مخاطب رد شد.', 'warning');
        this.cleanupCall();
      }
      return;
    }

    if (type === 'busy') {
      if (this.activeCallId === callId) {
        this.onToast('مخاطب در حال مکالمه دیگری است.', 'warning');
        this.cleanupCall();
      }
      return;
    }

    if (type === 'end') {
      if (this.activeCallId === callId || this.pendingOffer?.callId === callId) {
        this.onToast('تماس پایان یافت.', 'info');
        this.cleanupCall();
      }
    }
  }

  async acceptIncomingCall() {
    if (!this.pendingOffer) return;
    const { callId, peer, callType, sdp } = this.pendingOffer;
    this.stopRingtone();
    this.els.incomingModal.classList.add('hidden');

    try {
      this.localStream = await this.acquireMedia(callType);
      this.activeCallId = callId;
      this.activePeer = peer;
      this.activeCallType = callType;
      this.pendingOffer = null;
      this.micMuted = false;
      this.camMuted = false;

      this.showActiveOverlay(peer, callType, 'در حال اتصال...');
      this.pc = this.createPeerConnection(callId, peer.id, callType);

      await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      await this.flushPendingCandidates();

      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);

      await this.sendSignal({
        callId,
        calleeId: peer.id,
        callType,
        signalType: 'answer',
        payload: { sdp: answer }
      });
    } catch (err) {
      this.onToast(err.message || 'خطا در پاسخ به تماس.', 'error');
      await this.sendSignal({
        callId,
        calleeId: peer.id,
        callType,
        signalType: 'reject'
      }).catch(() => {});
      this.cleanupCall();
    }
  }

  async rejectIncomingCall() {
    if (!this.pendingOffer) return;
    const { callId, peer, callType } = this.pendingOffer;
    this.stopRingtone();
    this.els.incomingModal.classList.add('hidden');
    this.pendingOffer = null;

    await this.sendSignal({
      callId,
      calleeId: peer.id,
      callType,
      signalType: 'reject'
    }).catch(() => {});
    this.cleanupCall();
  }

  async endCall(notifyPeer = true) {
    if (notifyPeer && this.activeCallId && this.activePeer) {
      await this.sendSignal({
        callId: this.activeCallId,
        calleeId: this.activePeer.id,
        callType: this.activeCallType,
        signalType: 'end'
      }).catch(() => {});
    }
    this.cleanupCall();
  }

  async flushPendingCandidates() {
    if (!this.pc || !this.pc.remoteDescription) return;
    while (this.pendingCandidates.length > 0) {
      const candidate = this.pendingCandidates.shift();
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  }

  toggleMic() {
    if (!this.localStream) return;
    this.micMuted = !this.micMuted;
    this.localStream.getAudioTracks().forEach((t) => {
      t.enabled = !this.micMuted;
    });
    this.els.toggleMicBtn.classList.toggle('active', this.micMuted);
    this.els.toggleMicBtn.querySelector('span').textContent = this.micMuted ? 'وصل صدا' : 'قطع صدا';
  }

  toggleCamera() {
    if (!this.localStream || this.activeCallType !== 'video') return;
    this.camMuted = !this.camMuted;
    this.localStream.getVideoTracks().forEach((t) => {
      t.enabled = !this.camMuted;
    });
    this.els.toggleCamBtn.classList.toggle('active', this.camMuted);
    this.els.toggleCamBtn.querySelector('span').textContent = this.camMuted ? 'وصل دوربین' : 'قطع دوربین';
  }

  showActiveOverlay(peer, callType, statusText) {
    renderAvatar(this.els.activeAvatar, peer);
    const name = peer.display_name || peer.username;
    this.els.activeName.textContent = name;
    this.els.videoName.textContent = name;
    this.els.activeStatus.textContent = statusText;
    this.els.activeTimer.textContent = '00:00';
    this.els.videoTimer.textContent = '00:00';

    const isVideo = callType === 'video';
    this.els.remoteVideo.classList.toggle('hidden', !isVideo);
    this.els.localVideo.classList.toggle('hidden', !isVideo);
    this.els.videoHud.classList.toggle('hidden', !isVideo);
    this.els.audioPlaceholder.classList.toggle('hidden', isVideo);
    this.els.toggleCamBtn.classList.toggle('hidden', !isVideo);

    if (isVideo && this.localStream) {
      this.els.localVideo.srcObject = this.localStream;
    }

    this.els.toggleMicBtn.classList.remove('active');
    this.els.toggleMicBtn.querySelector('span').textContent = 'قطع صدا';
    this.els.toggleCamBtn.classList.remove('active');
    this.els.toggleCamBtn.querySelector('span').textContent = 'قطع دوربین';
    this.els.overlay.classList.remove('hidden');
  }

  startTimer() {
    if (this.timerInterval) return;
    this.callStartedAt = Date.now();
    this.timerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - this.callStartedAt) / 1000);
      const mins = String(Math.floor(elapsed / 60)).padStart(2, '0');
      const secs = String(elapsed % 60).padStart(2, '0');
      const formatted = `${mins}:${secs}`;
      this.els.activeTimer.textContent = formatted;
      this.els.videoTimer.textContent = formatted;
    }, 1000);
  }

  startRingtone() {
    this.stopRingtone();
    const beep = () => {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        this.audioCtx = this.audioCtx || new Ctx();
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 520;
        gain.gain.setValueAtTime(0.06, this.audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + 0.45);
        osc.connect(gain);
        gain.connect(this.audioCtx.destination);
        osc.start();
        osc.stop(this.audioCtx.currentTime + 0.45);
      } catch {
        // AudioContext may be blocked before user gesture
      }
    };
    beep();
    this.ringtoneTimer = setInterval(beep, 1600);
  }

  stopRingtone() {
    if (this.ringtoneTimer) {
      clearInterval(this.ringtoneTimer);
      this.ringtoneTimer = null;
    }
  }

  cleanupCall() {
    this.stopRingtone();
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    this.remoteStream = null;
    this.els.remoteVideo.srcObject = null;
    this.els.localVideo.srcObject = null;
    this.els.remoteAudio.srcObject = null;

    this.activeCallId = null;
    this.activePeer = null;
    this.pendingOffer = null;
    this.pendingCandidates = [];

    this.els.incomingModal.classList.add('hidden');
    this.els.overlay.classList.add('hidden');
  }
}
