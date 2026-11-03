import { createServer } from "node:http";
import { db } from "../db/client";
import { createApp } from "./app";
import { Hub } from "./hub";
import { MarketData } from "./market";

const market = new MarketData();
await market.load(db);
const hub = new Hub();
const { app, sessionParser } = createApp(db, market, hub);
const server = createServer(app);
hub.attach(server, sessionParser);

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => console.log(`Coverage Desk on http://localhost:${port}`));
