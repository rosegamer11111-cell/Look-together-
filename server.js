const express = require('express');
const http = require('http');
const { v4: uuidv4 } = require('uuid');
const app = express();
const server = http.createServer(app);
const io = require('socket.io')(server);

const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

// In-memory rooms store (for prototype). Structure:
// rooms[roomId] = { leader: socketId, videoUrl, paused: true/false, time: number, lastUpdate: Date, participants: Set(socketId) }
const rooms = {};

io.on('connection', (socket) => {
  console.log('socket connected', socket.id);

  socket.on('join', ({ roomId }) => {
    if (!roomId) {
      roomId = uuidv4().slice(0, 8);
    }

    socket.join(roomId);
    if (!rooms[roomId]) {
      rooms[roomId] = {
        leader: socket.id,
        videoUrl: '',
        paused: true,
        time: 0,
        lastUpdate: Date.now(),
        participants: new Set()
      };
    }
    rooms[roomId].participants.add(socket.id);

    // If there's no leader, set this socket as leader
    if (!rooms[roomId].leader) rooms[roomId].leader = socket.id;

    // Send room state to the joining socket
    socket.emit('room-state', {
      roomId,
      leader: rooms[roomId].leader,
      videoUrl: rooms[roomId].videoUrl,
      paused: rooms[roomId].paused,
      time: rooms[roomId].time
    });

    // Notify others about the new participant
    socket.to(roomId).emit('user-joined', { id: socket.id });

    console.log(`socket ${socket.id} joined room ${roomId}`);
  });

  socket.on('leader-action', ({ roomId, action }) => {
    const room = rooms[roomId];
    if (!room) return;
    if (socket.id !== room.leader) {
      // ignore actions from non-leaders
      console.log(`non-leader ${socket.id} attempted leader-action in ${roomId}`);
      return;
    }

    // expected action: { type: 'play'|'pause'|'seek'|'setVideo', time, videoUrl, timestamp }
    if (action.type === 'setVideo') {
      room.videoUrl = action.videoUrl || '';
    } else if (action.type === 'play') {
      room.paused = false;
      room.time = action.time || room.time;
    } else if (action.type === 'pause') {
      room.paused = true;
      room.time = action.time || room.time;
    } else if (action.type === 'seek') {
      room.time = action.time || room.time;
    }

    room.lastUpdate = Date.now();

    // broadcast to everyone in room (including leader to keep clients consistent)
    io.to(roomId).emit('sync', {
      action,
      leader: room.leader,
      time: room.time,
      paused: room.paused,
      videoUrl: room.videoUrl
    });
  });

  // Simple WebRTC signaling passthrough: forward to target socket
  socket.on('signal', ({ to, data }) => {
    io.to(to).emit('signal', { from: socket.id, data });
  });

  socket.on('become-leader', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;
    room.leader = socket.id;
    io.to(roomId).emit('new-leader', { leader: room.leader });
  });

  socket.on('disconnecting', () => {
    const roomIds = Array.from(socket.rooms).filter(r => r !== socket.id);
    for (const roomId of roomIds) {
      const room = rooms[roomId];
      if (!room) continue;
      room.participants.delete(socket.id);
      socket.to(roomId).emit('user-left', { id: socket.id });

      if (room.leader === socket.id) {
        // pick a new leader (first participant) or null
        const participants = Array.from(room.participants);
        room.leader = participants.length ? participants[0] : null;
        io.to(roomId).emit('new-leader', { leader: room.leader });
      }

      if (!room.participants.size) {
        // cleanup empty room
        delete rooms[roomId];
      }
    }
  });

});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
