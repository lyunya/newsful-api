import express from "express";
import { getNews } from "./news-service.js";
import { newsRateLimit } from "../middleware/rate-limit.js";
import { setCdnCache } from "../middleware/cdn-cache.js";

const newsRouter = express.Router();

newsRouter.get("/", newsRateLimit, async (req, res) => {
  const query = String(req.query.q ?? "")
    .trim()
    .slice(0, 100);

  try {
    const news = await getNews(query, {
      fetchImpl: req.app.get("newsFetchImpl") || fetch,
    });
    setCdnCache(res);
    res.json(news);
  } catch (error) {
    console.error("News feeds unavailable:", error.message);
    res.status(502).json({ error: "News feeds are unavailable right now" });
  }
});

export default newsRouter;
