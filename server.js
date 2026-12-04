const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static("public"));

const rooms = new Map();
const SUITS = ["♣", "♦", "♥", "♠"];
const RANKS = ["2","3","4","5","6","7","8","9","10","J","Q","K","A"];
const MAX_BUCK = 99;

function code() { return crypto.randomBytes(3).toString("hex").toUpperCase(); }
function deck() {
  const d = [];
  for (const suit of SUITS) for (let i=0;i<RANKS.length;i++) d.push({suit, rank:RANKS[i], value:i+2});
  return d.sort(() => Math.random() - .5);
}
function publicRoom(r) {
  return {
    code:r.code, hostId:r.hostId, phase:r.phase, dealerIndex:r.dealerIndex,
    pot:r.pot, carry:r.carry, trump:r.trump, currentTrick:r.currentTrick,
    leadSuit:r.leadSuit, turnId:r.turnId, trickNo:r.trickNo, payouts:r.payouts || {}, log:r.log || [],
    players:r.players.map(p => ({
      id:p.id, name:p.name, deer:p.deer, folded:p.folded, ready:p.ready,
      tricks:p.tricks, bucked:p.bucked, buckDue:p.buckDue,
      handCount:p.hand ? p.hand.length : 0
    }))
  };
}
function emitRoom(r) {
  io.to(r.code).emit("state", publicRoom(r));
  for (const p of r.players) {
    io.to(p.id).emit("private", {hand:p.hand || [], phase:r.phase, myTurn:r.turnId===p.id, trump:r.trump});
  }
}
function nextIndex(r, from, predicate) {
  for (let n=1;n<=r.players.length;n++) {
    const i=(from+n)%r.players.length;
    if (predicate(r.players[i])) return i;
  }
  return -1;
}
function activePlayers(r) { return r.players.filter(p => !p.folded); }
function startRound(r) {
  if (r.players.length < 3 || r.players.length > 9) return;
  r.phase = "deal"; r.payouts={}; r.pot = 0; r.currentTrick=[]; r.trickNo=0; r.leadSuit=null;
  r.turnId=null; r.trump=null; r.deck=deck(); r.log=[];
  r.players.forEach(p => {
    p.folded=false; p.ready=false; p.tricks=0; p.bucked=false; p.hand=[];
    r.pot += 3;
  });
  // Bucked players match the previous pot, capped individually, plus the $3 ante.
  for (const p of r.players) {
    if (p.pendingBuck > 0) {
      const payment = Math.min(p.pendingBuck, MAX_BUCK);
      r.pot += payment;
      p.buckDue = payment;
      p.pendingBuck = 0;
    } else p.buckDue = 0;
  }
  for (const p of r.players) p.hand = [r.deck.pop(), r.deck.pop(), r.deck.pop()];
  r.trump = r.deck.pop();
  r.phase="decide";
  r.decisionIndex=(r.dealerIndex+1)%r.players.length;
  r.turnId=r.players[r.decisionIndex].id;
  emitRoom(r);
}
function finishDecisions(r) {
  const active=activePlayers(r);
  if (active.length === 0) {
    r.phase="finished"; r.turnId=null; r.log.push("Everyone folded. The pot carries forward.");
    r.carry=r.pot; emitRoom(r); return;
  }
  if (active.length === 1) {
    active[0].tricks=3;
    r.phase="finished"; r.turnId=null;
    r.log.push(`${active[0].name} was the only player in. They take the pot.`);
    emitRoom(r); return;
  }
  r.phase="play";
  r.trickNo=1;
  const lead=(r.dealerIndex+1)%r.players.length;
  r.turnId=r.players[lead].folded ? r.players[nextIndex(r, lead-1, p=>!p.folded)].id : r.players[lead].id;
  r.currentTrick=[]; r.leadSuit=null;
  emitRoom(r);
}
function cardBeats(a,b,lead,trump) {
  const at=a.suit===trump.suit, bt=b.suit===trump.suit;
  if (at && !bt) return true;
  if (!at && bt) return false;
  if (at && bt) return a.value>b.value;
  if (a.suit===lead && b.suit!==lead) return true;
  if (a.suit!==lead && b.suit===lead) return false;
  return a.suit===b.suit && a.value>b.value;
}
function finishTrick(r) {
  let best=r.currentTrick[0];
  for (const play of r.currentTrick.slice(1)) if (cardBeats(play.card,best.card,r.leadSuit,r.trump)) best=play;
  const winner=r.players.find(p=>p.id===best.id);
  winner.tricks++;
  r.log.push(`${winner.name} wins trick ${r.trickNo}.`);
  r.currentTrick=[];
  r.trickNo++;
  if (r.trickNo>3) { settle(r); return; }
  r.leadSuit=null; r.turnId=winner.id;
  emitRoom(r);
}
function settle(r) {
  r.phase="finished"; r.turnId=null;
  const share=r.pot/3;
  const winners=r.players.filter(p=>!p.folded && p.tricks>0);
  r.payouts={};
  for (const p of winners) r.payouts[p.id]=share*p.tricks;
  for (const p of r.players) {
    if (!p.folded && p.tricks===0) {
      p.bucked=true;
      p.pendingBuck=Math.min(r.pot,MAX_BUCK);
      p.buckDue=p.pendingBuck;
      r.log.push(`${p.name} got BUCKED — owes $${p.pendingBuck.toFixed(2)} toward the next pot, plus the $3 ante.`);
    }
  }
  const paid=Object.values(r.payouts).reduce((a,b)=>a+b,0);
  r.carry=Math.max(0,r.pot-paid);
  r.log.push("Round complete. Payouts are shown in the table.");
  emitRoom(r);
}
io.on("connection", socket => {
  socket.on("create", ({name,deer}) => {
    const c=code();
    const p={id:socket.id,name:(name||"Camper").slice(0,18),deer:deer||"buck",hand:[],folded:false,tricks:0,pendingBuck:0,buckDue:0,bucked:false,ready:false};
    const r={code:c,hostId:socket.id,players:[p],phase:"lobby",dealerIndex:0,pot:0,carry:0,trump:null,currentTrick:[],leadSuit:null,turnId:null,trickNo:0,log:[]};
    rooms.set(c,r); socket.join(c); socket.emit("joined",{code:c,host:true}); emitRoom(r);
  });
  socket.on("join", ({code:c,name,deer}) => {
    const r=rooms.get((c||"").toUpperCase());
    if (!r) return socket.emit("errorMsg","Room code not found.");
    if (r.phase!=="lobby") return socket.emit("errorMsg","That game has already started.");
    if (r.players.length>=9) return socket.emit("errorMsg","This room is full (9 players maximum).");
    if (r.players.some(p=>p.id===socket.id)) return;
    r.players.push({id:socket.id,name:(name||"Camper").slice(0,18),deer:deer||"buck",hand:[],folded:false,tricks:0,pendingBuck:0,buckDue:0,bucked:false,ready:false});
    socket.join(r.code); socket.emit("joined",{code:r.code,host:false}); emitRoom(r);
  });
  socket.on("start", () => {
    const r=[...rooms.values()].find(x=>x.hostId===socket.id);
    if (!r || r.phase!=="lobby") return;
    if (r.players.length<3) return socket.emit("errorMsg","You need at least 3 players to start.");
    startRound(r);
  });
  socket.on("decision", ({action,exchange}) => {
    const r=[...rooms.values()].find(x=>x.players.some(p=>p.id===socket.id));
    if (!r || r.phase!=="decide" || r.turnId!==socket.id) return;
    const p=r.players.find(x=>x.id===socket.id);
    if (action==="fold") {
      p.folded=true; p.hand=[]; r.log.push(`${p.name} folded. Their $3 ante stays in the pot.`);
    } else if (action==="play") {
      const n=Math.max(0,Math.min(2,Number(exchange)||0));
      for (let i=0;i<n;i++) p.hand.pop();
      for (let i=0;i<n;i++) p.hand.push(r.deck.pop());
      p.ready=true; r.log.push(`${p.name} is playing and exchanged ${n} card(s).`);
    } else return;
    const i=nextIndex(r,r.decisionIndex,x=>!x.ready && !x.folded);
    if (i===-1) finishDecisions(r);
    else { r.decisionIndex=i; r.turnId=r.players[i].id; emitRoom(r); }
  });
  socket.on("playCard", ({index}) => {
    const r=[...rooms.values()].find(x=>x.players.some(p=>p.id===socket.id));
    if (!r || r.phase!=="play" || r.turnId!==socket.id) return;
    const p=r.players.find(x=>x.id===socket.id);
    const card=p.hand[Number(index)];
    if (!card) return;
    if (r.leadSuit && p.hand.some(c=>c.suit===r.leadSuit) && card.suit!==r.leadSuit) {
      return socket.emit("errorMsg","You must follow suit if you have it.");
    }
    if (!r.leadSuit) r.leadSuit=card.suit;
    p.hand.splice(Number(index),1);
    r.currentTrick.push({id:p.id,card});
    const active=activePlayers(r);
    const playedIds=r.currentTrick.map(x=>x.id);
    if (r.currentTrick.length===active.length) finishTrick(r);
    else {
      const i=nextIndex(r,r.players.findIndex(x=>x.id===socket.id),x=>!x.folded && !playedIds.includes(x.id));
      r.turnId=r.players[i].id; emitRoom(r);
    }
  });
  socket.on("nextRound", () => {
    const r=[...rooms.values()].find(x=>x.hostId===socket.id);
    if (!r || r.phase!=="finished") return;
    r.dealerIndex=(r.dealerIndex+1)%r.players.length;
    startRound(r);
  });
  socket.on("disconnect", () => {
    for (const [c,r] of rooms) {
      const idx=r.players.findIndex(p=>p.id===socket.id);
      if (idx>=0 && r.phase==="lobby") {
        r.players.splice(idx,1);
        if (!r.players.length) rooms.delete(c);
        else { if(r.hostId===socket.id) r.hostId=r.players[0].id; emitRoom(r); }
      } else if (idx>=0) {
        r.players[idx].disconnected=true; emitRoom(r);
      }
    }
  });
});
const PORT=process.env.PORT||3000;
server.listen(PORT,()=>console.log(`BUCK UP running on ${PORT}`));
