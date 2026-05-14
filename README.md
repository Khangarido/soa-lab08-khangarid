# SOA API Gateway
## Lab 08 - API Gateway, Redis Caching & VPC Security

### Тайлбар
Node.js Express ашигласан API Gateway. Redis кэш болон VPC аюулгүй байдлыг хэрэгжүүлсэн.

---

### Droplet дээр суулгах

```bash
# 1. SSH холболт
ssh root@GATEWAY_DROPLET_IP

# 2. GitHub-аас код татах
git clone https://github.com/your-username/soa-api-gateway.git
cd soa-api-gateway

# 3. Redis суулгах
sudo apt update && sudo apt install redis-server -y
sudo systemctl enable redis-server
sudo systemctl start redis-server
redis-cli ping   # PONG гарвал амжилттай

# 4. Node.js суулгах (хэрэв байхгүй бол)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install nodejs -y

# 5. Dependencies суулгах
npm install --production

# 6. Environment variables тохируулах
export JSON_SERVICE_URL=http://10.116.0.3:8080
export SOAP_SERVICE_URL=http://10.116.0.4:8080
export FILE_SERVICE_URL=http://10.116.0.5:8080

# 7. Gateway эхлүүлэх
node src/gateway.js
```

### Docker-оор ажиллуулах

```bash
docker build -t api-gateway .

docker run -d -p 3000:3000 \
  --network host \
  -e JSON_SERVICE_URL=http://10.116.0.3:8080 \
  -e SOAP_SERVICE_URL=http://10.116.0.4:8080 \
  -e FILE_SERVICE_URL=http://10.116.0.5:8080 \
  --name api-gateway \
  api-gateway
```

---

### Routing хүснэгт

| URL | Зорилт сервис |
|-----|--------------|
| `/api/users/**` | JSON Service (Private IP) |
| `/api/soap/**` | SOAP Service (Private IP) |
| `/api/files/**` | File Manager (Private IP) |
| `/health` | Gateway өөрөө |
| `POST /cache/invalidate` | Cache устгах |

---

### Cache шалгах (Postman)

```
GET http://GATEWAY_IP:3000/api/users
# 1-р хүсэлт: X-Cache: MISS
# 2-р хүсэлт: X-Cache: HIT  (хурдан ~6ms)
```
