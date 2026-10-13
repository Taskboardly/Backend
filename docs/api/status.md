# Status API

## GET /v1

### Summary

Return a minimal API reachability payload.

### Auth

- Required: no
- Mechanism: public
- Permission: none

### Request

Path params: none.

Query params: none.

Body: none.

Validation: none.

### Success Response

Status: `200 OK`

```json
{
  "item": {
    "status": "ok"
  }
}
```

### Error Responses

| Status | When                                | Response notes                            |
| ------ | ----------------------------------- | ----------------------------------------- |
| 500    | API process has an unexpected error | Standard error response with `requestId`. |

### FE Integration

- Interface: inline `{ status: "ok" }`
- API function: root smoke test only
- Query key: none
- Invalidate after mutation: none
- Screens: dev health check, deployment smoke test

## GET /v1/status

### Summary

Smoke-test endpoint for FE/dev tooling to confirm the API v1 process is reachable.

### Auth

- Required: no
- Mechanism: public
- Permission: none

### Request

Path params: none.

Query params: none.

Body: none.

Validation: none.

### Success Response

Status: `200 OK`

```json
{
  "item": {
    "message": "APIs V1 are ready to use.",
    "notifications": {
      "sockets": { "connected": 1, "adapter": "memory" },
      "worker": { "enabled": true },
      "queues": {
        "notification-email": { "waiting": 0, "active": 0, "delayed": 1, "failed": 0, "completed": 12, "paused": 0 },
        "notification-cron": { "waiting": 0, "active": 0, "delayed": 3, "failed": 0, "completed": 2, "paused": 0 }
      }
    }
  }
}
```

Field notes:

| Field                                  | Type                      | Nullable | Notes                                                                                                   |
| -------------------------------------- | ------------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| message                                | string                    | no       | Static status message.                                                                                  |
| notifications                          | object                    | yes      | `null` only when collecting metrics throws (never a 500).                                               |
| notifications.sockets.connected        | number                    | no       | Socket.IO clients connected to **this** instance (namespace `/notifications`); not summed across a cluster. |
| notifications.sockets.adapter          | `memory` \| `redis`       | no       | Adapter actually attached (env `SOCKET_REDIS_ADAPTER_ENABLED=true` but Redis down at boot → `memory`). |
| notifications.worker.enabled           | boolean                   | no       | `NOTIFICATION_WORKER_ENABLED` of this instance.                                                         |
| notifications.queues.&lt;name&gt;      | object                    | yes      | `waiting`, `active`, `delayed`, `failed`, `completed`, `paused`; `null` when Redis does not answer within 1.5 s. |

Counts only, no user data; the endpoint stays public for smoke tests.

### Error Responses

| Status | When                                | Response notes                            |
| ------ | ----------------------------------- | ----------------------------------------- |
| 500    | API process has an unexpected error | Standard error response with `requestId`. |

### FE Integration

- Interface: inline `{ message: string; notifications: NotificationMetrics | null }`
- API function: health/status smoke test only
- Query key: none
- Invalidate after mutation: none
- Screens: dev health check, deployment smoke test

### Examples

Request:

```bash
curl http://localhost:8017/api/v1/status
```

Response:

```json
{
  "item": {
    "message": "APIs V1 are ready to use.",
    "notifications": {
      "sockets": { "connected": 0, "adapter": "memory" },
      "worker": { "enabled": true },
      "queues": { "notification-email": null, "notification-cron": null }
    }
  }
}
```

`queues.*` are `null` here because Redis was stopped; HTTP status stays `200`.

## GET /v1/health

### Summary

Health endpoint for checking service dependencies.

### Auth

- Required: no
- Mechanism: public
- Permission: none

### Request

Path params: none.

Query params: none.

Body: none.

Validation: none.

### Success Response

Status: `200 OK`

Response shape is owned by `HealthService`; every status endpoint is wrapped in `{ item }` by the global response interceptor.

```json
{
  "item": {
    "status": "ok",
    "timestamp": "2026-05-31T00:00:00.000Z",
    "uptime": 123.45,
    "services": {
      "postgres": "up",
      "redis": "up"
    }
  }
}
```

Field notes:

| Field             | Type   | Nullable | Notes                        |
| ----------------- | ------ | -------- | ---------------------------- |
| status            | string | no       | `ok` when dependencies pass. |
| timestamp         | string | no       | ISO timestamp.               |
| uptime            | number | no       | Process uptime in seconds.   |
| services.postgres | string | no       | `up` or `down`.              |
| services.redis    | string | no       | `up` or `down`.              |

### Error Responses

| Status | When                                | Response notes                            |
| ------ | ----------------------------------- | ----------------------------------------- |
| 500    | Dependency check fails unexpectedly | Standard error response with `requestId`. |

### FE Integration

- Interface: health-check only
- API function: deployment/ops smoke test only
- Query key: none
- Invalidate after mutation: none
- Screens: none

### Examples

Request:

```bash
curl http://localhost:8017/api/v1/health
```

Response:

```json
{
  "item": {
    "status": "ok",
    "timestamp": "2026-05-31T00:00:00.000Z",
    "uptime": 123.45,
    "services": {
      "postgres": "up",
      "redis": "up"
    }
  }
}
```
