// =========================================
// Lab 08 - API Gateway
// Redis Cache + Routing + VPC аюулгүй байдал
// Хангарьд - 22B1NUM4730
// =========================================

const express = require('express');
const { createClient } = require('redis');
const axios = require('axios');
const morgan = require('morgan');

const app = express();
app.use(express.json());
app.use(express.text({ type: 'text/xml' }));

// HTTP хүсэлтийн log харуулна
app.use(morgan('[:date[iso]] :method :url :status :response-time ms'));

// ---- Тохиргоо (Environment Variable-аас авна) ----
const PORT             = process.env.PORT             || 3000;
const JSON_SERVICE_URL = process.env.JSON_SERVICE_URL || 'http://localhost:8081';
const SOAP_SERVICE_URL = process.env.SOAP_SERVICE_URL || 'http://localhost:8080';
const FILE_SERVICE_URL = process.env.FILE_SERVICE_URL || 'http://localhost:8082';
const REDIS_URL        = process.env.REDIS_URL        || 'redis://localhost:6379';
const CACHE_TTL        = parseInt(process.env.CACHE_TTL) || 60;

// ---- Redis клиент ----
const redis = createClient({ url: REDIS_URL });
redis.on('error', (err) => console.error('[Redis] Алдаа:', err.message));
redis.on('connect', ()  => console.log('[Redis] Амжилттай холбогдлоо'));

// =========================================
// Redis Cache Middleware
// Зөвхөн GET хүсэлтийг кэшлэнэ
// =========================================
async function cacheMiddleware(req, res, next) {
    // POST/PUT/DELETE кэшлэхгүй
    if (req.method !== 'GET') {
        return next();
    }

    const cacheKey = `gateway:${req.originalUrl}`;

    try {
        const cached = await redis.get(cacheKey);

        if (cached) {
            // Cache HIT - Redis-ээс авч буцаана (хурдан!)
            console.log(`[Cache HIT]  ${req.method} ${req.originalUrl}`);
            res.setHeader('X-Cache', 'HIT');
            res.setHeader('X-Cache-Key', cacheKey);
            res.setHeader('Content-Type', 'application/json');
            return res.send(cached);
        }

        // Cache MISS - backend-аас авна
        console.log(`[Cache MISS] ${req.method} ${req.originalUrl}`);
        res.setHeader('X-Cache', 'MISS');

        // res.json-г override хийж кэшэд хадгална
        const originalJson = res.json.bind(res);
        res.json = async (data) => {
            try {
                await redis.setEx(cacheKey, CACHE_TTL, JSON.stringify(data));
                console.log(`[Cache SET]  ${req.originalUrl} (TTL: ${CACHE_TTL}с)`);
            } catch (e) {
                console.warn('[Cache] Хадгалж чадсангүй:', e.message);
            }
            return originalJson(data);
        };

        next();
    } catch (err) {
        // Redis доголдсон ч Gateway ажиллах ёстой
        console.error('[Cache] Redis алдаа, bypass:', err.message);
        next();
    }
}

// =========================================
// Туслах: Proxy хүсэлт явуулах
// =========================================
async function proxyRequest(req, res, targetUrl, serviceName) {
    try {
        const startTime = Date.now();

        const response = await axios({
            method:  req.method,
            url:     targetUrl,
            data:    req.body,
            headers: {
                'Content-Type':  req.headers['content-type'] || 'application/json',
                'Authorization': req.headers['authorization'] || '',
                'SOAPAction':    req.headers['soapaction'] || '',
            },
            timeout: 15000,
        });

        const duration = Date.now() - startTime;
        console.log(`[Proxy] ${serviceName} -> ${duration}ms`);

        res.status(response.status).json(response.data);

    } catch (err) {
        if (err.response) {
            // Backend алдааны хариу буцаасан
            console.error(`[Proxy Error] ${serviceName}: ${err.response.status}`);
            res.status(err.response.status).json(err.response.data);
        } else if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND') {
            console.error(`[Proxy Error] ${serviceName} холбогдохгүй байна`);
            res.status(503).json({ error: `${serviceName} боломжгүй байна` });
        } else {
            console.error(`[Proxy Error] ${serviceName}: ${err.message}`);
            res.status(500).json({ error: 'Gateway алдаа гарлаа' });
        }
    }
}

// =========================================
// ROUTING
// =========================================

// --- /api/users/** -> JSON Service ---
app.all('/api/users*', cacheMiddleware, async (req, res) => {
    const path = req.originalUrl.replace('/api/users', '') || '/';
    const targetUrl = `${JSON_SERVICE_URL}/users${path}`;
    console.log(`[Route] ${req.method} /api/users* -> JSON Service: ${targetUrl}`);
    await proxyRequest(req, res, targetUrl, 'JSON Service');
});

// --- /api/soap/** -> SOAP Service ---
app.all('/api/soap*', cacheMiddleware, async (req, res) => {
    const path = req.originalUrl.replace('/api/soap', '') || '/ws';
    const targetUrl = `${SOAP_SERVICE_URL}${path}`;
    console.log(`[Route] ${req.method} /api/soap* -> SOAP Service: ${targetUrl}`);

    try {
        const response = await axios({
            method: req.method,
            url:    targetUrl,
            data:   req.body,
            headers: {
                'Content-Type': 'text/xml',
                'SOAPAction':   req.headers['soapaction'] || '',
            },
            timeout: 15000,
        });
        res.status(response.status).send(response.data);
    } catch (err) {
        if (err.response) {
            res.status(err.response.status).send(err.response.data);
        } else {
            res.status(503).json({ error: 'SOAP Service боломжгүй байна' });
        }
    }
});

// --- /api/files/** -> File Manager Service ---
// Файл хуулалт кэшлэхгүй (POST учраас)
app.all('/api/files*', async (req, res) => {
    const path = req.originalUrl.replace('/api/files', '') || '/files';
    const targetUrl = `${FILE_SERVICE_URL}/files${path}`;
    console.log(`[Route] ${req.method} /api/files* -> File Manager: ${targetUrl}`);
    await proxyRequest(req, res, targetUrl, 'File Manager');
});

// =========================================
// Cache Invalidation
// POST /cache/invalidate { "pattern": "/api/users*" }
// =========================================
app.post('/cache/invalidate', async (req, res) => {
    const { pattern } = req.body;
    if (!pattern) {
        return res.status(400).json({ error: 'pattern талбар шаардлагатай' });
    }
    try {
        const keys = await redis.keys(`gateway:${pattern}`);
        if (keys.length > 0) {
            await redis.del(keys);
            console.log(`[Cache INVALIDATE] ${keys.length} кэш устгасан`);
        }
        res.json({ invalidated: keys.length, pattern });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =========================================
// Health Check
// =========================================
app.get('/health', async (req, res) => {
    let redisStatus = false;
    try {
        await redis.ping();
        redisStatus = true;
    } catch (_) {}

    res.json({
        status:    'OK',
        gateway:   true,
        redis:     redisStatus,
        services: {
            json:  JSON_SERVICE_URL,
            soap:  SOAP_SERVICE_URL,
            files: FILE_SERVICE_URL,
        },
        timestamp: new Date().toISOString(),
    });
});

// ---- Сервер эхлүүлэх ----
async function main() {
    try {
        await redis.connect();
    } catch (err) {
        console.warn('[Redis] Холбогдож чадсангүй, кэшгүйгээр ажиллана:', err.message);
    }

    app.listen(PORT, () => {
        console.log('=========================================');
        console.log(`[Gateway] Port ${PORT} дээр ажиллаж байна`);
        console.log(`[Gateway] JSON Service  -> ${JSON_SERVICE_URL}`);
        console.log(`[Gateway] SOAP Service  -> ${SOAP_SERVICE_URL}`);
        console.log(`[Gateway] File Manager  -> ${FILE_SERVICE_URL}`);
        console.log(`[Gateway] Redis Cache   -> ${REDIS_URL}`);
        console.log(`[Gateway] Cache TTL     -> ${CACHE_TTL}с`);
        console.log('=========================================');
    });
}

main().catch(console.error);
