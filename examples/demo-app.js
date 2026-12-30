import express from "express";
import { apiTracker } from "api-monitor-sdk";

const apiKey = process.env.MONITOR_API_KEY;
if (typeof apiKey !== "string" || apiKey.trim() === "") {
  throw new Error("MONITOR_API_KEY must contain a project API key.");
}

const app = express();
app.use(apiTracker({
  apiKey,
  trackerUrl: "http://127.0.0.1:4000",
  batchSize: 1,
}));

app.get("/users/:id", (req, res) => res.json({ id: req.params.id }));
app.get("/slow", (_req, res) => setTimeout(() => res.send("done"), 2000));
app.get("/error", (_req, res) => res.status(500).json({ error: "demo_error" }));

app.listen(3000, "127.0.0.1", () => {
  console.log("Demo app listening at http://127.0.0.1:3000");
});
