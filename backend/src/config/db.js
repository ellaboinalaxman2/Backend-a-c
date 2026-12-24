const mongoose = require("mongoose");
const env = require("./env");

let connected = false;
let lastError = "";

async function connectMongo() {
  try {
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 2500,
    });
    connected = true;
    lastError = "";
    console.log("[MongoDB] Connected");
  } catch (err) {
    connected = false;
    lastError = "Connection failed";
    console.warn(`[MongoDB] Unavailable (${lastError}). Using local JSON report store fallback.`);
  }

  mongoose.connection.on("disconnected", () => {
    connected = false;
  });
  mongoose.connection.on("reconnected", () => {
    connected = true;
    lastError = "";
  });

  return connected;
}

function getMongoStatus() {
  return {
    connected: connected && mongoose.connection.readyState === 1,
    mode: connected && mongoose.connection.readyState === 1 ? "mongodb" : "json-fallback",
    error: connected ? "" : lastError,
  };
}

module.exports = { connectMongo, getMongoStatus };
