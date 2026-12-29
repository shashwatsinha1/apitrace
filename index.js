import express from "express";
import { apiTracker } from "./tracker.js";

const app = express();

app.use(apiTracker({
  apiKey: process.env.PROJECT_API_KEY,
  trackerUrl: "http://127.0.0.1:4000",
  batchSize: 50,
  flushIntervalMs: 5000,
  maskIp: true,
}));

app.get("/users/:id", (req, res) => res.json({ id: req.params.id }));
app.get("/slow", (req, res) => setTimeout(() => res.send("done"), 2000));

app.listen(3000, () => console.log("App: http://localhost:3000"));
