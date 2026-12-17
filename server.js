const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(__dirname));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

const KINGDOM_NAMES = [
  "مملكة النور",
  "مملكة الصحراء",
  "مملكة الجبال",
  "مملكة الساحل"
];

function createInitialState() {
  return {
    turn: 1,
    currentKingdomIndex: 0,
    winner: null,
    logs: ["بدأت الحرب والازدهار بين الممالك الأربع!"],
    kingdoms: KINGDOM_NAMES.map((name, idx) => ({
      id: idx,
      name,
      playerId: null,
      gold: 150,
      food: 150,
      industry: 100,
      happiness: 75,
      army: 25,
      farms: 1,
      workshops: 1,
      taxRate: 15,
      actionsLeft: 2
    }))
  };
}

let gameState = createInitialState();

function addLog(message) {
  gameState.logs.unshift(message);
  if (gameState.logs.length > 20) {
    gameState.logs.pop();
  }
}

function applyTurnIncome(kingdom) {
  const foodProduced = kingdom.farms * 25;
  const industryProduced = kingdom.workshops * 20;
  const foodConsumed = Math.max(10, Math.floor(kingdom.army * 0.6) + 15);
  const goldEarned = Math.round(kingdom.taxRate * 2.2);

  kingdom.food = Math.max(0, kingdom.food + foodProduced - foodConsumed);
  kingdom.industry += industryProduced;
  kingdom.gold += goldEarned;

  if (kingdom.food === 0) {
    kingdom.happiness = Math.max(0, kingdom.happiness - 15);
  } else if (kingdom.food > foodConsumed * 2) {
    kingdom.happiness = Math.min(100, kingdom.happiness + 3);
  }

  if (kingdom.taxRate >= 25) {
    kingdom.happiness = Math.max(0, kingdom.happiness - 6);
  } else if (kingdom.taxRate <= 10) {
    kingdom.happiness = Math.min(100, kingdom.happiness + 4);
  }

  addLog(
    `حصاد ${kingdom.name}: +${goldEarned} ذهب، +${foodProduced} طعام (-${foodConsumed} استهلاك)، +${industryProduced} صناعة.`
  );
}

function checkWinner() {
  for (const k of gameState.kingdoms) {
    if (k.happiness >= 95 && k.army >= 80 && k.gold >= 300) {
      gameState.winner = k.name;
      addLog(`انتصار عظيم! ${k.name} حققت الازدهار والقوة والسيادة!`);
      return;
    }
  }
}

io.on("connection", (socket) => {
  socket.emit("gameState", gameState);

  socket.on("claimKingdom", (kingdomId) => {
    if (typeof kingdomId !== "number" || !gameState.kingdoms[kingdomId]) return;

    gameState.kingdoms.forEach((k) => {
      if (k.playerId === socket.id) {
        k.playerId = null;
      }
    });

    const target = gameState.kingdoms[kingdomId];
    if (!target.playerId) {
      target.playerId = socket.id;
      addLog(`لاعب انضم إلى قيادة ${target.name}.`);
      io.emit("gameState", gameState);
    }
  });

  socket.on("performAction", (actionType) => {
    if (gameState.winner) return;

    const current = gameState.kingdoms[gameState.currentKingdomIndex];
    if (!current || current.playerId !== socket.id) {
      socket.emit("errorMsg", "ليس دورك الآن أو لم تختر مملكتك بعد.");
      return;
    }

    if (current.actionsLeft <= 0) {
      socket.emit("errorMsg", "لقد أنهيت حركاتك في هذا الدور. اضغط إنهاء الدور.");
      return;
    }

    let performed = false;

    if (actionType === "buildFarm") {
      if (current.gold >= 50 && current.industry >= 30) {
        current.gold -= 50;
        current.industry -= 30;
        current.farms += 1;
        current.happiness = Math.min(100, current.happiness + 2);
        addLog(`${current.name} بنت مزرعة جديدة لزيادة الغذاء.`);
        performed = true;
      } else {
        socket.emit("errorMsg", "تحتاج إلى 50 ذهب و30 صناعة لبناء مزرعة.");
      }
    } else if (actionType === "buildWorkshop") {
      if (current.gold >= 60 && current.industry >= 20) {
        current.gold -= 60;
        current.industry -= 20;
        current.workshops += 1;
        addLog(`${current.name} أنشأت ورشة/منجماً جديداً لتعزيز الصناعة.`);
        performed = true;
      } else {
        socket.emit("errorMsg", "تحتاج إلى 60 ذهب و20 صناعة لبناء ورشة.");
      }
    } else if (actionType === "recruitArmy") {
      if (current.gold >= 55 && current.food >= 30) {
        current.gold -= 55;
        current.food -= 30;
        current.army += 15;
        addLog(`${current.name} جنّدت 15 جندياً جديداً لتقوية الجيش.`);
        performed = true;
      } else {
        socket.emit("errorMsg", "تحتاج إلى 55 ذهب و30 طعام لتجنيد الجيش.");
      }
    } else if (actionType === "festival") {
      if (current.gold >= 40 && current.food >= 25) {
        current.gold -= 40;
        current.food -= 25;
        current.happiness = Math.min(100, current.happiness + 12);
        addLog(`${current.name} أقامت احتفالاً للشعب وارتفعت السعادة.`);
        performed = true;
      } else {
        socket.emit("errorMsg", "تحتاج إلى 40 ذهب و25 طعام لإقامة احتفال.");
      }
    } else if (actionType === "attackNext") {
      if (current.army < 15) {
        socket.emit("errorMsg", "تحتاج إلى 15 جندياً على الأقل لشن هجوم.");
      } else {
        const defender =
          gameState.kingdoms[(gameState.currentKingdomIndex + 1) % gameState.kingdoms.length];
        const attackerPower = current.army + Math.floor(current.happiness * 0.2);
        const defenderPower = defender.army + Math.floor(defender.happiness * 0.2);

        if (attackerPower >= defenderPower) {
          const lootGold = Math.min(defender.gold, 45);
          const lootIndustry = Math.min(defender.industry, 25);
          defender.gold -= lootGold;
          defender.industry -= lootIndustry;
          current.gold += lootGold;
          current.industry += lootIndustry;
          current.army = Math.max(5, current.army - 8);
          defender.army = Math.max(5, defender.army - 12);
          defender.happiness = Math.max(0, defender.happiness - 8);
          addLog(
            `هجوم ناجح! ${current.name} انتصرت على ${defender.name} وغنمت ${lootGold} ذهب و${lootIndustry} صناعة.`
          );
        } else {
          current.army = Math.max(5, current.army - 12);
          defender.army = Math.max(5, defender.army - 6);
          current.happiness = Math.max(0, current.happiness - 6);
          addLog(
            `صدّت ${defender.name} هجوم ${current.name} ببسالة!`
          );
        }
        performed = true;
      }
    }

    if (performed) {
      current.actionsLeft -= 1;
      checkWinner();
      io.emit("gameState", gameState);
    }
  });

  socket.on("changeTax", (newTax) => {
    if (gameState.winner) return;
    const current = gameState.kingdoms[gameState.currentKingdomIndex];
    if (!current || current.playerId !== socket.id) return;

    if ([10, 15, 25].includes(newTax)) {
      current.taxRate = newTax;
      addLog(`${current.name} عدّلت نسبة الضرائب إلى ${newTax}%.`);
      io.emit("gameState", gameState);
    }
  });

  socket.on("endTurn", () => {
    if (gameState.winner) return;
    const current = gameState.kingdoms[gameState.currentKingdomIndex];
    if (!current || current.playerId !== socket.id) {
      socket.emit("errorMsg", "لا يمكنك إنهاء دور ليس دورك.");
      return;
    }

    applyTurnIncome(current);
    checkWinner();

    gameState.currentKingdomIndex =
      (gameState.currentKingdomIndex + 1) % gameState.kingdoms.length;

    if (gameState.currentKingdomIndex === 0) {
      gameState.turn += 1;
    }

    gameState.kingdoms[gameState.currentKingdomIndex].actionsLeft = 2;
    io.emit("gameState", gameState);
  });

  socket.on("resetGame", () => {
    gameState = createInitialState();
    io.emit("gameState", gameState);
  });

  socket.on("disconnect", () => {
    let changed = false;
    gameState.kingdoms.forEach((k) => {
      if (k.playerId === socket.id) {
        k.playerId = null;
        changed = true;
        addLog(`غادر قائد ${k.name}، والمملكة متاحة لاختيار لاعب جديد.`);
      }
    });
    if (changed) {
      io.emit("gameState", gameState);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Four Kingdoms server running on port ${PORT}`);
});
