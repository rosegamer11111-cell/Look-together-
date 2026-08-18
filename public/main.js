// Completed client script for Watch Together prototype
const socket = io();

// Utilities
function log(msg) {
  const p = document.getElementById('log');
  p.textContent = `${new Date().toLocaleTimeString()} - ${msg}\n` + p.textContent;
}
function uid() { return Math.random().toString(36).slice(2,9); }

// Get or create roomId from path or query
let roomId = null;
const pathParts = location.pathname.split('/');
if (pathParts[1] === 'room' && pathParts[2]) {
  roomId = pathParts[2];
} else {
  // If no room in path, generate and push state
  roomId = uid();
  history.replaceState(null, '', `/room/${roomId}`);
}

const videoEl = document.getElementById('video');
const videoUrlInput = document.getElementById('videoUrl');
const setVideoBtn = document.getElementById('setVideoBtn');
const whatsappShare = document.getElementById('whatsappShare');
const becomeLeaderBtn = document.getElementById('becomeLeaderBtn');
const localVideo = document.getElementById('localVideo');
const startCallBtn = document.getElementById('startCallBtn');
const remotes = document.getElementById('remotes');
document.getElementById('roomInfo').textContent = `Room: ${roomId}`;

let myId = null;
let leaderId = null;
let isLeader = false;
let roomVideoUrl = '';
let peers = {}; // peer connections: key = remote socket id, value = { pc, el }
let localStream = null;
let suppressEmit = false; // when we apply remote sync, don't emit leader-action

// join room on connect
socket.on('connect', () => {
  myId = socket.id;
  socket.emit('join', { roomId });
  log('connected, joined room ' + roomId);
});

// ---- Room state / sync handling ----
socket.on('room-state', (state) => {
  leaderId = state.leader;
  isLeader = (leaderId === myId);
  updateLeaderUI();

  videoUrlInput.value = state.videoUrl || '';
  roomVideoUrl = state.videoUrl || '';

  if (roomVideoUrl) {
    // load video (if different)
    if (videoEl.src !== roomVideoUrl) {
      videoEl.src = roomVideoUrl;
    }
    // set time and paused/play according to leader state
    suppressEmit = true;
    try {
      videoEl.currentTime = Math.max(0, state.time || 0);
    } catch (e) { /* ignore if not ready */ }
    if (state.paused) {
      videoEl.pause();
    } else {
      const p = videoEl.play();
      if (p && p.catch) p.catch(()=>{ /* autoplay blocked */ });
    }
  }

  log(`room-state received. leader=${leaderId} me=${myId} isLeader=${isLeader}`);
  setTimeout(()=> suppressEmit = false, 200); // small grace window
});

socket.on('sync', ({ action, leader, time, paused, videoUrl }) => {
  leaderId = leader;
  isLeader = (leaderId === myId);
  updateLeaderUI();

  // apply video URL change
  if (videoUrl && videoUrl !== roomVideoUrl) {
    roomVideoUrl = videoUrl;
    videoUrlInput.value = videoUrl;
    videoEl.src = videoUrl;
  }

  // apply time/paused updates (from leader)
  suppressEmit = true;
  if (typeof time === 'number') {
    try {
      // only change time if drift is significant (>0.5s)
      if (Math.abs(videoEl.currentTime - time) > 0.5) {
        videoEl.currentTime = time;
      }
    } catch (e) {}
  }
  if (paused) {
    videoEl.pause();
  } else {
    const p = videoEl.play();
    if (p && p.catch) p.catch(()=>{ /* autoplay blocked */ });
  }
  log(`sync from leader (${leaderId}): ${action.type}`);
  setTimeout(()=> suppressEmit = false, 200);
});

socket.on('user-joined', ({ id }) => {
  log('user-joined: ' + id);
  // If we have local media, initiate peer connection to them
  if (localStream) {
    createPeer(id, true);
  }
});

socket.on('user-left', ({ id }) => {
  log('user-left: ' + id);
  removePeer(id);
});

socket.on('new-leader', ({ leader }) => {
  leaderId = leader;
  isLeader = (leaderId === myId);
  updateLeaderUI();
  log('new leader: ' + leaderId);
});

// Signaling for WebRTC
socket.on('signal', async ({ from, data }) => {
  if (!peers[from]) {
    // create a peer entry (answerer) and not createOffer immediately
    createPeer(from, false);
  }
  const pc = peers[from].pc;
  if (data.type === 'offer') {
    await pc.setRemoteDescription(new RTCSessionDescription(data));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('signal', { to: from, data: pc.localDescription });
  } else if (data.type === 'answer') {
    await pc.setRemoteDescription(new RTCSessionDescription(data));
  } else if (data.candidate) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (e) {
      console.warn('Failed to add ICE candidate', e);
    }
  }
});

// ---- UI helpers and events ----
function updateLeaderUI() {
  // show who the leader is and enable/disable controls
  const ri = document.getElementById('roomInfo');
  ri.textContent = `Room: ${roomId} — Leader: ${leaderId === null ? 'none' : leaderId}${leaderId === myId ? ' (you)' : ''}`;

  // only leader allowed to control the player UI
  if (isLeader) {
    videoEl.controls = true;
    setVideoBtn.disabled = false;
    becomeLeaderBtn.disabled = true;
  } else {
    videoEl.controls = false; // prevent manual play/pause/seek for non-leader
    setVideoBtn.disabled = true;
    becomeLeaderBtn.disabled = false;
  }
}

// When leader clicks Set Video
setVideoBtn.addEventListener('click', () => {
  if (!isLeader) return alert('Only the leader can set the video.');
  const url = videoUrlInput.value.trim();
  if (!url) return alert('Enter a public MP4/video URL accessible to all participants.');
  roomVideoUrl = url;
  videoEl.src = url;
  socket.emit('leader-action', { roomId, action: { type: 'setVideo', videoUrl: url } });
  // also seek to 0
  socket.emit('leader-action', { roomId, action: { type: 'seek', time: 0 } });
  log('leader set video: ' + url);
});

// Become leader (request)
becomeLeaderBtn.addEventListener('click', () => {
  socket.emit('become-leader', { roomId });
  log('requested to become leader');
});

// WhatsApp invite
whatsappShare.addEventListener('click', () => {
  const text = `Join my Watch Together room: ${location.href}`;
  const wa = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  window.open(wa, '_blank');
});

// Leader-controlled play/pause/seek handlers
videoEl.addEventListener('play', () => {
  if (!isLeader || suppressEmit) return;
  const time = videoEl.currentTime;
  socket.emit('leader-action', { roomId, action: { type: 'play', time } });
  log('leader play @' + time.toFixed(2));
});
videoEl.addEventListener('pause', () => {
  if (!isLeader || suppressEmit) return;
  const time = videoEl.currentTime;
  socket.emit('leader-action', { roomId, action: { type: 'pause', time } });
  log('leader pause @' + time.toFixed(2));
});
let seekTimer = null;
videoEl.addEventListener('seeking', () => {
  // throttle seeks to avoid spamming
  if (!isLeader || suppressEmit) return;
  if (seekTimer) clearTimeout(seekTimer);
  seekTimer = setTimeout(() => {
    const time = videoEl.currentTime;
    socket.emit('leader-action', { roomId, action: { type: 'seek', time } });
    log('leader seek to ' + time.toFixed(2));
  }, 150);
});

// ---- Simple WebRTC mesh call ----
startCallBtn.addEventListener('click', async () => {
  if (!localStream) {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      localVideo.srcObject = localStream;
      log('got local media');
      // create peers for existing participants (server will notify future joins via user-joined)
      // request a list of participants isn't implemented on server; server signals user-joined to existing clients when someone joins,
      // so we only need to wait for future join events. But to start connections to currently-present peers, we can ask server for room-state
      // which includes leader only in this prototype. For simplicity, we'll trust user-joined events.
    } catch (e) {
      alert('Could not get camera/mic: ' + e.message);
      return;
    }
    // Initiate peer connections for existing participants (if server notified them already)
    // If peers were created because they joined earlier, createPeer was not called then, so we can iterate current clients via socket.io isn't exposed here.
    // We'll rely on the server to emit 'user-joined' to everyone when someone connects; so existing participants will get us via that flow.
  } else {
    // already started: toggle off
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
    localVideo.srcObject = null;
    // close peers
    for (const id of Object.keys(peers)) removePeer(id);
    peers = {};
    log('stopped local media and closed peers');
  }
});

// Create a peer connection and optionally create an offer
function createPeer(remoteId, createOffer) {
  if (peers[remoteId]) return peers[remoteId];
  const pc = new RTCPeerConnection({
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' }
      // For production, add TURN servers here.
    ]
  });

  // add local tracks
  if (localStream) {
    for (const t of localStream.getTracks()) {
      pc.addTrack(t, localStream);
    }
  }

  // when we get remote track, attach to a video element
  const remoteEl = document.createElement('video');
  remoteEl.autoplay = true;
  remoteEl.playsInline = true;
  remoteEl.width = 200;
  remoteEl.style.background = 'black';
  remotes.appendChild(remoteEl);

  pc.addEventListener('track', (ev) => {
    // attach first stream
    if (ev.streams && ev.streams[0]) {
      remoteEl.srcObject = ev.streams[0];
    } else {
      // fallback
      const ms = new MediaStream();
      ev.track && ms.addTrack(ev.track);
      remoteEl.srcObject = ms;
    }
  });

  pc.addEventListener('icecandidate', (e) => {
    if (e.candidate) {
      socket.emit('signal', { to: remoteId, data: { candidate: e.candidate } });
    }
  });

  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
      removePeer(remoteId);
    }
  });

  peers[remoteId] = { pc, el: remoteEl };

  if (createOffer) {
    (async () => {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('signal', { to: remoteId, data: pc.localDescription });
      } catch (e) {
        console.error('offer failed', e);
      }
    })();
  }

  return peers[remoteId];
}

function removePeer(remoteId) {
  const info = peers[remoteId];
  if (!info) return;
  try {
    info.pc.close();
  } catch (e) {}
  try {
    if (info.el && info.el.parentNode) info.el.parentNode.removeChild(info.el);
  } catch (e) {}
  delete peers[remoteId];
}

// ---- cleanup before unload ----
window.addEventListener('beforeunload', () => {
  try { socket.close(); } catch (e) {}
  for (const id of Object.keys(peers)) {
    try { peers[id].pc.close(); } catch (e) {}
  }
});

// initial UI update
updateLeaderUI();
log('client initialized');
