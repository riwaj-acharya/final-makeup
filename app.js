/* PrivateComm — frontend-only demo
   Features:
   - Local signup/login saved in localStorage
   - Create/Join rooms saved locally
   - Meeting UI: chat, emoji, file send, manual WebRTC signaling,
     audio/video via getUserMedia + RTCPeerConnection (manual copy/paste signaling)
   - Delete room removes data from localStorage (permanent in this browser)
*/

/* ---------- Utilities ---------- */
const $ = id => document.getElementById(id);
const toast = msg => {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(()=>t.classList.add('hidden'), 3000);
};

const STORAGE_KEYS = {
  USERS: 'pc_users_v1',
  SESS: 'pc_session_v1',
  ROOMS: 'pc_rooms_v1'
};

function readJSON(k){ try{ return JSON.parse(localStorage.getItem(k))||{} } catch(e){ return {} } }
function writeJSON(k,v){ localStorage.setItem(k, JSON.stringify(v)) }

/* ---------- Auth / Data ---------- */
function getUsers(){ return readJSON(STORAGE_KEYS.USERS) } // { username: {password, displayName? } }
function saveUsers(u){ writeJSON(STORAGE_KEYS.USERS, u) }

function getSession(){ return readJSON(STORAGE_KEYS.SESS) } // { username }
function setSession(s){ writeJSON(STORAGE_KEYS.SESS, s) }
function clearSession(){ localStorage.removeItem(STORAGE_KEYS.SESS) }

function getRooms(){ return readJSON(STORAGE_KEYS.ROOMS) } // {roomName: {password, messages:[], createdBy, createdAt}}
function saveRooms(r){ writeJSON(STORAGE_KEYS.ROOMS, r) }

/* ---------- UI Elements ---------- */
const auth = $('auth'), dashboard = $('dashboard'), meeting = $('meeting');
const signupForm = $('signup-form'), loginForm = $('login-form');

function show(el){ el.classList.remove('hidden') }
function hide(el){ el.classList.add('hidden') }

function switchToDashboard(){
  hide(auth); show(dashboard); hide(meeting);
  const sess = getSession();
  $('me-username').textContent = sess.username;
  $('info-username').textContent = sess.username;
  $('info-rooms').textContent = Object.keys(getRooms()).length;
}

/* ---------- Auth Handlers ---------- */
$('to-login').addEventListener('click', e=>{ e.preventDefault(); hide(signupForm); show(loginForm) })
$('to-signup').addEventListener('click', e=>{ e.preventDefault(); hide(loginForm); show(signupForm) })

$('su-btn').addEventListener('click', ()=>{
  const u = $('su-username').value.trim();
  const p = $('su-password').value;
  if(!u || !p){ toast('Enter username & password'); return }
  const users = getUsers();
  if(users[u]){ toast('Username exists — choose another') ; return }
  users[u] = { password: p };
  saveUsers(users);
  setSession({ username: u });
  toast('Account created — logged in');
  switchToDashboard();
});

$('li-btn').addEventListener('click', ()=>{
  const u = $('li-username').value.trim();
  const p = $('li-password').value;
  if(!u || !p){ toast('Enter username & password'); return }
  const users = getUsers();
  if(!users[u] || users[u].password !== p){ toast('Invalid credentials'); return }
  setSession({ username: u });
  toast('Logged in');
  switchToDashboard();
});

$('logout').addEventListener('click', ()=>{
  clearSession();
  hide(dashboard); show(auth);
});

/* ---------- Dashboard: create/join/counters ---------- */
$('create-room-btn').addEventListener('click', ()=>{
  const name = $('create-room-name').value.trim();
  const pass = $('create-room-pass').value;
  if(!name || !pass){ toast('Room name and password required'); return }
  const rooms = getRooms();
  if(rooms[name]){ toast('Room already exists'); return }
  const sess = getSession();
  rooms[name] = { password: pass, messages: [], createdBy: sess.username, createdAt: Date.now() };
  saveRooms(rooms);
  toast(`Room "${name}" created`);
  $('info-rooms').textContent = Object.keys(rooms).length;
  enterRoom(name);
});

$('join-room-btn').addEventListener('click', ()=>{
  const name = $('join-room-name').value.trim();
  const pass = $('join-room-pass').value;
  if(!name || !pass){ toast('Room name and password required'); return }
  const rooms = getRooms();
  if(!rooms[name] || rooms[name].password !== pass){ toast('No such room or wrong password'); return }
  toast(`Joining "${name}"`);
  enterRoom(name);
});

$('clear-my-data').addEventListener('click', ()=>{
  // deletes all local storage data for this app
  if(!confirm('Delete ALL local data for PrivateComm in this browser? This cannot be undone.')) return;
  localStorage.removeItem(STORAGE_KEYS.USERS);
  localStorage.removeItem(STORAGE_KEYS.ROOMS);
  localStorage.removeItem(STORAGE_KEYS.SESS);
  location.reload();
});

/* ---------- Meeting state & WebRTC ---------- */
let currentRoom = null;
let localDisplayName = '';
let pc = null;
let dataChannel = null;
let localStream = null;

/* DOM refs used in meeting */
const chatWindow = $('chat-window');
const chatInput = $('chat-input');
const sendChatBtn = $('send-chat');
const usernameInput = $('meeting-username-input');
const setUsernameBtn = $('set-username');
const roomTitle = $('room-title');
const meetingUsernameLabel = $('meeting-username');
const localVideo = $('localVideo');
const remoteVideo = $('remoteVideo');

function enterRoom(roomName){
  const rooms = getRooms();
  if(!rooms[roomName]){ toast('Room disappeared'); return }
  currentRoom = roomName;
  hide(dashboard); hide(auth); show(meeting);
  roomTitle.textContent = roomName;
  meetingUsernameLabel.textContent = getSession().username;
  usernameInput.value = getSession().username;
  loadChatWindow();
}

/* Chat rendering */
function renderMessage(msg){
  const div = document.createElement('div');
  div.className = 'chat-message ' + (msg.sender === getSession().username ? 'msg-me' : 'msg-other');
  const header = document.createElement('div');
  header.style.fontSize='12px';
  header.style.opacity=0.8;
  header.style.marginBottom='6px';
  header.textContent = msg.displayName + ' · ' + (new Date(msg.ts).toLocaleString());
  const body = document.createElement('div');

  if(msg.type === 'text'){
    body.textContent = msg.text;
  } else if(msg.type === 'file'){
    const link = document.createElement('a');
    link.href = msg.url;
    link.download = msg.filename || 'file';
    link.textContent = `📁 ${msg.filename} (click to download)`;
    link.target='_blank';
    body.appendChild(link);
  }

  div.appendChild(header);
  div.appendChild(body);
  chatWindow.appendChild(div);
  chatWindow.scrollTop = chatWindow.scrollHeight;
}

function loadChatWindow(){
  chatWindow.innerHTML = '';
  const rooms = getRooms();
  const r = rooms[currentRoom];
  if(!r) return;
  (r.messages || []).forEach(renderMessage);
}

/* Chat send (saves to local room storage and transmits on data channel if present) */
function pushMessageLocal(msg){
  const rooms = getRooms();
  if(!rooms[currentRoom]) return;
  rooms[currentRoom].messages = rooms[currentRoom].messages || [];
  rooms[currentRoom].messages.push(msg);
  saveRooms(rooms);
  renderMessage(msg);
}

sendChatBtn.addEventListener('click', ()=>{
  const text = chatInput.value.trim();
  if(!text) return;
  const msg = { type: 'text', text, sender: getSession().username, displayName: localDisplayName || getSession().username, ts: Date.now() };
  pushMessageLocal(msg);
  chatInput.value = '';
  // transmit through data channel if available
  if(dataChannel && dataChannel.readyState === 'open'){
    dataChannel.send(JSON.stringify({ kind:'chat', payload:msg }));
  }
});

/* username setting in meeting */
setUsernameBtn.addEventListener('click', ()=>{
  localDisplayName = usernameInput.value.trim() || getSession().username;
  meetingUsernameLabel.textContent = localDisplayName;
  toast('Display name set: ' + localDisplayName);
});

/* file send */
let fileToSend = null;
$('file-input').addEventListener('change', e=>{
  fileToSend = e.target.files[0];
  if(fileToSend) toast(`Selected ${fileToSend.name}`);
});
$('send-file').addEventListener('click', ()=>{
  if(!fileToSend){ toast('Choose a file first'); return }
  const reader = new FileReader();
  reader.onload = () => {
    const b64 = reader.result;
    const msg = {
      type:'file', filename: fileToSend.name, url: b64,
      sender: getSession().username, displayName: localDisplayName || getSession().username, ts: Date.now()
    };
    pushMessageLocal(msg);
    if(dataChannel && dataChannel.readyState === 'open'){
      // send in a single JSON (beware large files in real scenario)
      dataChannel.send(JSON.stringify({ kind:'file', payload: msg }));
    }
    fileToSend = null;
    $('file-input').value = '';
  };
  reader.readAsDataURL(fileToSend);
});

/* emoji quick insert */
$('emoji-btn').addEventListener('click', ()=> {
  chatInput.value += '😊';
  chatInput.focus();
});

/* Leave / End meeting / Delete room */
$('leave-room').addEventListener('click', () => {
  if(confirm('Leave meeting?')) { cleanupConnection(); hide(meeting); show(dashboard) }
});
$('leave-only').addEventListener('click', () => {
  if(confirm('Leave meeting (keep chat)?')) { cleanupConnection(); hide(meeting); show(dashboard) }
});
$('end-meeting').addEventListener('click', () => {
  // deletes chat messages only
  if(!confirm('End meeting and permanently delete chat history for this room?')) return;
  const rooms = getRooms();
  if(rooms[currentRoom]) { rooms[currentRoom].messages = []; saveRooms(rooms); }
  toast('Chat deleted');
  loadChatWindow();
});
$('delete-room').addEventListener('click', () => {
  if(!confirm('Permanently delete this room and its chat (local browser only)?')) return;
  const rooms = getRooms();
  delete rooms[currentRoom];
  saveRooms(rooms);
  toast('Room deleted locally');
  cleanupConnection();
  hide(meeting); show(dashboard);
  $('info-rooms').textContent = Object.keys(rooms).length;
});

/* ---------- WebRTC (manual signaling) ---------- */
const configuration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

async function startLocalStream(){
  try{
    localStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:true });
    localVideo.srcObject = localStream;
  }catch(e){
    console.warn('getUserMedia failed', e);
    toast('Could not access mic/camera — grant permission or use audio-only');
  }
}

$('toggle-audio').addEventListener('click', ()=> {
  if(!localStream) return startLocalStream();
  localStream.getAudioTracks().forEach(t => t.enabled = !t.enabled);
  toast('Mic ' + (localStream.getAudioTracks()[0].enabled ? 'on' : 'off'));
});
$('toggle-video').addEventListener('click', ()=> {
  if(!localStream) return startLocalStream();
  localStream.getVideoTracks().forEach(t => t.enabled = !t.enabled);
  toast('Cam ' + (localStream.getVideoTracks()[0].enabled ? 'on' : 'off'));
});

$('start-call').addEventListener('click', async ()=>{
  await startLocalStream();
  await createPeerConnection();
  // create data channel and offer
  dataChannel = pc.createDataChannel('chat');
  setupDataChannelEvents(dataChannel);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  $('create-offer').value = JSON.stringify(pc.localDescription);
  toast('Offer created — copy the text and send to remote');
});

$('hangup').addEventListener('click', ()=> {
  cleanupConnection();
  toast('Call ended locally');
});

/* Make peer connection and attach handlers */
async function createPeerConnection(){
  if(pc) { console.warn('pc exists'); return }
  pc = new RTCPeerConnection(configuration);
  pc.onicecandidate = e => {
    // ICE candidates will be in the localDescription; user can copy it from the create-offer / set answer area
    console.log('ice', e);
  };
  pc.ontrack = e => {
    remoteVideo.srcObject = e.streams[0];
  };
  pc.ondatachannel = (e) => {
    dataChannel = e.channel;
    setupDataChannelEvents(dataChannel);
  };
  // add local tracks
  if(localStream) {
    for (const t of localStream.getTracks()) pc.addTrack(t, localStream);
  }
}

/* Data channel events */
function setupDataChannelEvents(dc){
  dc.onopen = () => { toast('Data channel open — chat ready'); }
  dc.onmessage = (ev) => {
    try{
      const obj = JSON.parse(ev.data);
      if(obj.kind === 'chat' && obj.payload){
        pushMessageLocal(obj.payload); // insert to local store and UI
      } else if(obj.kind === 'file' && obj.payload){
        pushMessageLocal(obj.payload);
      }
    }catch(e){
      console.log('raw data', ev.data);
    }
  };
}

/* Manual signaling: Make Offer (already handled by Start Call), Accept Offer, Set Answer */
$('make-offer').addEventListener('click', async ()=>{
  await startLocalStream();
  await createPeerConnection();
  dataChannel = pc.createDataChannel('chat');
  setupDataChannelEvents(dataChannel);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  $('create-offer').value = JSON.stringify(pc.localDescription);
  toast('Offer created — copy and send');
});

$('accept-offer').addEventListener('click', async ()=>{
  const remote = $('create-offer').value.trim();
  if(!remote){ toast('Paste remote offer first'); return }
  try{
    const obj = JSON.parse(remote);
    await startLocalStream();
    await createPeerConnection();
    await pc.setRemoteDescription(obj);
    // add local tracks (if not already)
    if(localStream){
      for (const t of localStream.getTracks()) pc.addTrack(t, localStream);
    }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    $('create-offer').value = JSON.stringify(pc.localDescription);
    toast('Answer created — copy and send back to remote');
  }catch(e){ console.error(e); toast('Failed to accept offer: invalid JSON or incompatible') }
});

$('set-answer').addEventListener('click', async ()=>{
  const remote = $('create-offer').value.trim();
  if(!remote){ toast('Paste remote answer first'); return }
  try{
    const obj = JSON.parse(remote);
    await pc.setRemoteDescription(obj);
    toast('Remote answer set — connection in progress');
  }catch(e){ console.error(e); toast('Failed to set remote answer'); }
});

function cleanupConnection(){
  if(dataChannel){ try{ dataChannel.close() }catch(e){} dataChannel=null }
  if(pc){ try{ pc.close() }catch(e){} pc=null }
  if(localStream){ localStream.getTracks().forEach(t=>t.stop()); localStream=null; localVideo.srcObject = null; remoteVideo.srcObject = null; }
}

/* ---------- Load saved chat into meeting if any ---------- */
function resumeIfSession(){
  const sess = getSession();
  if(sess && sess.username){
    hide(auth);
    show(dashboard);
    $('me-username').textContent = sess.username;
    $('info-username').textContent = sess.username;
    $('info-rooms').textContent = Object.keys(getRooms()).length;
  } else {
    show(auth);
  }
}
resumeIfSession();

/* When meeting is open, ensure chat changes from remote are loaded: in this demo there is no auto-sync — messages are local
   For the WebRTC data channel messages arrive and are inserted into local storage so both sides see them once they accept.
*/

/* Final: safe unload cleanup */
window.addEventListener('beforeunload', ()=>{
  cleanupConnection();
});
