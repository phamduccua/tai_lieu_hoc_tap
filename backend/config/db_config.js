require("dotenv").config();
const { MongoClient } = require('mongodb');

const username = encodeURIComponent(process.env.MONGO_USERNAME);
const password = encodeURIComponent(process.env.MONGO_PASSWORD);
const host = process.env.MONGO_HOST;
const port = process.env.MONGO_PORT;

const url = `mongodb://${username}:${password}@${host}:${port}`;

const client = new MongoClient(url);

let db = null;

async function connectDB() {
    if (db) return db;

    await client.connect();
    db = client.db(process.env.MONGO_DATABASE);

    console.log("Connected to MongoDB");

    return db;
}

function getDB() {
    if (!db) {
        throw new Error("Database chưa được kết nối. Hãy gọi connectDB() trước.");
    }
    return db;
}

module.exports = { connectDB, getDB };
