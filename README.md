# Đề tài 05 - Hệ thống xử lý tệp bất đồng bộ

Hệ thống cho phép người dùng tải lên tệp và gửi yêu cầu xử lý nền (tạo thumbnail, chuyển đổi định dạng ảnh, nén ZIP). File API tiếp nhận yêu cầu, lưu metadata vào PostgreSQL, đẩy job vào hàng đợi RabbitMQ; Processing Worker nhận job bất đồng bộ, xử lý tệp, lưu kết quả vào File Storage và cập nhật trạng thái trong Database.

## 1. Kiến trúc hệ thống

```text
Client (Web UI / REST) -> File API (Express) -> RabbitMQ -> Processing Worker -> File Storage
                               |                                    |
                               +------------> PostgreSQL <----------+
```

### Thành phần
- **File API** (`src/api/`): Cung cấp REST API + giao diện Web UI tại `http://localhost:3000`.
- **RabbitMQ**: Hàng đợi bền vững (`durable: true`, message `persistent: true`) tách biệt API và Worker.
- **Processing Worker** (`src/worker/index.js`): Tiến trình độc lập nhận job từ RabbitMQ (`prefetch=1`), thực hiện xử lý tệp bằng `sharp` (thumbnail/convert) và `archiver` (ZIP), cập nhật trạng thái `Pending -> Processing -> Completed | Failed`.
- **PostgreSQL** (`db/init.sql`): Lưu thông tin tệp (`files`), job, trạng thái, đường dẫn kết quả và thông báo lỗi (`jobs`).
- **File Storage**: Thư mục/volume dùng chung giữa API và Worker (`storage/uploads` và `storage/results`).

## 2. Chạy nhanh bằng Docker Compose

Yêu cầu: đã cài và mở **Docker Desktop**.

```bash
docker compose up --build
```

Sau khi khởi chạy:
- **Web UI & File API**: `http://localhost:3000`
- **RabbitMQ Management UI**: `http://localhost:15672` (user/pass: `guest` / `guest`)
- **PostgreSQL**: `localhost:5432` (db: `file_processor`, user/pass: `postgres` / `postgres`)

Dừng hệ thống:
```bash
docker compose down
```

## 3. Chạy local (không cần build image API/Worker)

1. Cài dependencies:
```bash
npm install
```
2. Tạo file `.env` từ `.env.example`:
```bash
copy .env.example .env
```
3. Đảm bảo PostgreSQL và RabbitMQ đang chạy (có thể chạy riêng 2 service bằng `docker compose up -d postgres rabbitmq`).
4. Chạy API và Worker ở 2 terminal riêng:
```bash
npm run start:api
npm run start:worker
```

## 4. Danh sách API

| Method | Endpoint | Mô tả |
|---|---|---|
| `POST` | `/files` | Tải tệp lên (`multipart/form-data`, field `file`), lưu vào File Storage + DB |
| `GET` | `/files` | Danh sách tệp đã tải lên |
| `GET` | `/files/{id}` | Xem thông tin chi tiết một tệp |
| `POST` | `/jobs` | Tạo job xử lý (`Pending`) và đẩy vào RabbitMQ |
| `GET` | `/jobs` | Danh sách job (hỗ trợ `?status=Completed&fileId=...`) |
| `GET` | `/jobs/{id}` | Tra cứu trạng thái, thời gian và thông tin kết quả của job |
| `GET` | `/files/{id}/result` | Tải tệp kết quả đã xử lý (hỗ trợ `?jobId=...` và `?inline=1`) |
| `GET` | `/health` | Kiểm tra trạng thái dịch vụ API |

### Các loại xử lý (`operation`) hỗ trợ trong `POST /jobs`
1. `thumbnail`: Tạo ảnh thumbnail WebP. Options: `{ "width": 300, "height": 300, "fit": "cover", "quality": 82 }`.
2. `convert`: Chuyển đổi định dạng ảnh (`webp`, `jpeg`, `png`, `avif`). Options: `{ "targetFormat": "webp", "quality": 85 }`.
3. `compress`: Nén bất kỳ tệp nào thành `.zip` (deflate level 9).

### Ví dụ kiểm thử nhanh bằng `curl`

```bash
# 1. Tải tệp lên
curl -X POST http://localhost:3000/files -F "file=@sample.png"

# 2. Tạo job tạo thumbnail (thay <FILE_ID> bằng id trả về ở bước 1)
curl -X POST http://localhost:3000/jobs \
  -H "Content-Type: application/json" \
  -d '{"fileId":"<FILE_ID>","operation":"thumbnail","options":{"width":300,"height":300}}'

# 3. Tra cứu trạng thái job
curl http://localhost:3000/jobs/<JOB_ID>

# 4. Xem danh sách job
curl http://localhost:3000/jobs

# 5. Tải kết quả đã xử lý
curl -O -J http://localhost:3000/files/<FILE_ID>/result
```

## 5. Kiểm thử tự động

```bash
npm test
```
