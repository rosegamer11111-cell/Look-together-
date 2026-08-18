# Watch Together - Prototype

This is a minimal prototype for a leader-controlled "watch together" website with WhatsApp invite links and a simple WebRTC mesh call.

Features
- Leader (room creator) controls playback: set video URL, play, pause, seek. Only leader actions are accepted and synced to participants.
- WhatsApp invite button that opens WhatsApp with the room URL prefilled.
- Basic WebRTC mesh for camera/mic using Socket.io as the signaling server (suitable for small groups).

Run locally
1. Install dependencies: `npm install`
2. Start server: `npm start`
3. Open `http://localhost:3000/room/<id>` or just `http://localhost:3000/` (the client will generate a room id)

Notes & next steps
- This prototype stores rooms in memory. If you need persistence across restarts add a database.
- For reliable WebRTC connectivity behind NATs, add TURN servers (coturn) and include them in the RTCPeerConnection iceServers.
- This does not handle authentication or stable user identities; "leader" is the first connected socket. Consider adding logins/nicknames.
- Be mindful of copyright and streaming rights when sharing video URLs. This prototype expects publicly-accessible MP4s.

