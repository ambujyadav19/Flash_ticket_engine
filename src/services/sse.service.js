const { subClient, EVENT_UPDATES_CHANNEL } = require('../config/redis');

// Map<eventId, Set<{ res: import('express').Response, heartbeat: NodeJS.Timeout }>>
const subscribers = new Map();
let isSubscribed = false;
let subscribePromise = null;

function broadcastUpdate(eventId, payload) {
    const clients = subscribers.get(String(eventId));
    if (!clients || clients.size === 0) return;

    const frame = `data: ${JSON.stringify(payload)}\n\n`;
    for (const client of clients) {
        if (!client.res.writableEnded) {
            client.res.write(frame);
        }
    }
}

function handleMessage(channel, message) {
    if (channel !== EVENT_UPDATES_CHANNEL) return;
    try {
        const payload = JSON.parse(message);
        if (payload && payload.eventId) {
            broadcastUpdate(payload.eventId, payload);
        }
    } catch (err) {
        if (process.env.NODE_ENV !== 'test') {
            console.error('[SSE] Failed to parse Pub/Sub message:', err.message);
        }
    }
}

async function initPubSub() {
    if (isSubscribed) return;
    if (subscribePromise) return subscribePromise;

    subscribePromise = (async () => {
        if (subClient.status === 'wait') {
            await subClient.connect();
        }
        subClient.on('message', handleMessage);
        await subClient.subscribe(EVENT_UPDATES_CHANNEL);
        isSubscribed = true;
    })();

    try {
        await subscribePromise;
    } finally {
        subscribePromise = null;
    }
}

async function subscribeClient(req, res, event) {
    await initPubSub();

    const eventId = String(event._id);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
    }

    // Send initial seat snapshot immediately upon connecting
    const initialPayload = {
        eventId,
        availableSeats: event.availableSeats,
        timestamp: new Date().toISOString(),
    };
    res.write(`data: ${JSON.stringify(initialPayload)}\n\n`);

    const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
            res.write(': ping\n\n');
        }
    }, 25000);

    const clientEntry = { res, heartbeat };
    if (!subscribers.has(eventId)) {
        subscribers.set(eventId, new Set());
    }
    subscribers.get(eventId).add(clientEntry);

    req.on('close', () => {
        clearInterval(heartbeat);
        const set = subscribers.get(eventId);
        if (set) {
            set.delete(clientEntry);
            if (set.size === 0) {
                subscribers.delete(eventId);
            }
        }
    });
}

function closeAllStreams() {
    for (const clients of subscribers.values()) {
        for (const client of clients) {
            clearInterval(client.heartbeat);
            if (!client.res.writableEnded) {
                client.res.end();
            }
        }
    }
    subscribers.clear();
}

module.exports = {
    initPubSub,
    subscribeClient,
    closeAllStreams,
};