#!/usr/bin/env bash
# Checklist bảo mật notification (phần 11 Bước 6). Usage: bash scripts/notification-security.sh [BASE_URL]
# Cần BE chạy + seed 01 (admin/member) + Node (socket-smoke.mjs). Đóng FE khi chạy (rate limit theo IP, khóa 60 s ở cuối).
set -uo pipefail
BASE="${1:-http://localhost:8017/api/v1}"
ORIGIN="${BASE%%/api*}"
J=$(mktemp -d); trap 'rm -rf "$J"' EXIT
FAIL=0
login() { curl -s -c "$J/$1" -H 'Content-Type: application/json' -d "{\"email\":\"$2\",\"password\":\"$3\"}" "$BASE/auth/login" -o "$J/login-$1"; }
cookie_value() { awk -v name="$2" '$6==name {print $7}' "$J/$1"; }
expect() { # expect <label> <expected_status> <curl args...>
  local label="$1" want="$2"; shift 2
  local got; got=$(curl -s -o "$J/body" -w '%{http_code}' "$@")
  if [[ "$got" == "$want" ]]; then echo "✓ $label → $got"; else echo "✗ $label → $got (expected $want)"; head -c 300 "$J/body"; echo; FAIL=$((FAIL+1)); fi
}
json() { python3 -c "import sys,json; d=json.load(sys.stdin); print($1)"; }

login admin admin@example.com Admin@123456
sleep 1.1   # 2 login cùng giây → refresh token trùng (P2002)
login member member@example.com Member@123456
ADMIN_TOKEN=$(cookie_value admin accessToken); MEMBER_TOKEN=$(cookie_value member accessToken); MEMBER_REFRESH=$(cookie_value member refreshToken)
ADMIN_NOTIF_ID=$(curl -s -b "$J/admin" "$BASE/me/notifications?limit=1" | json 'd["items"][0]["id"]')
BOARD_ID=$(curl -s -b "$J/admin" "$BASE/boards" | json '[b for b in (d.get("items") or d) if b["boardCode"]=="PIPC"][0]["id"]')
CARD_ID=$(curl -s -b "$J/admin" "$BASE/boards/$BOARD_ID/cards?limit=100" | json '[c for c in (d.get("items") or d) if c["cardCode"]=="PIPC-1"][0]["id"]')
echo "admin notification=$ADMIN_NOTIF_ID board=$BOARD_ID card=$CARD_ID"

echo "── IDOR (D13: 404, không 403)"
expect "IDOR PATCH read"        404 -b "$J/member" -X PATCH  "$BASE/me/notifications/$ADMIN_NOTIF_ID/read"
expect "IDOR DELETE"            404 -b "$J/member" -X DELETE "$BASE/me/notifications/$ADMIN_NOTIF_ID"
expect "id không tồn tại"       404 -b "$J/member" -X PATCH  "$BASE/me/notifications/999999999/read"
expect "id không phải số"       400 -b "$J/member" -X PATCH  "$BASE/me/notifications/abc/read"
echo "── Whitelist DTO"
expect "query userId"           400 -b "$J/member" "$BASE/me/notifications?userId=1"
expect "query recipientUserId"  400 -b "$J/member" "$BASE/me/notifications?recipientUserId=1"
expect "body read-all extra"    400 -b "$J/member" -X POST -H 'Content-Type: application/json' -d '{"userId":1}' "$BASE/me/notifications/read-all"
expect "cursor hỏng"            400 -b "$J/member" "$BASE/me/notifications?cursor=@@@"
expect "cursor giả hợp lệ"      200 -b "$J/member" "$BASE/me/notifications?cursor=$(printf '2099-01-01T00:00:00.000Z|1' | basenc --base64url -w0 | tr -d '=')"
expect "boardId board lạ"       200 -b "$J/member" "$BASE/me/notifications?boardId=999999"
expect "preferences 20 item"    400 -b "$J/member" -X PUT -H 'Content-Type: application/json' -d "{\"items\":$(python3 -c 'import json; print(json.dumps([{"type":"CARD_ASSIGNED","channel":"IN_APP","enabled":True}]*20))')}" "$BASE/me/notification-preferences"
expect "preferences cặp trùng"  400 -b "$J/member" -X PUT -H 'Content-Type: application/json' -d '{"items":[{"type":"CARD_ASSIGNED","channel":"IN_APP","enabled":true},{"type":"CARD_ASSIGNED","channel":"IN_APP","enabled":false}]}' "$BASE/me/notification-preferences"
expect "preferences BOARD_INVITED/EMAIL" 400 -b "$J/member" -X PUT -H 'Content-Type: application/json' -d '{"items":[{"type":"BOARD_INVITED","channel":"EMAIL","enabled":true}]}' "$BASE/me/notification-preferences"
expect "preferences userId lạ"  400 -b "$J/member" -X PUT -H 'Content-Type: application/json' -d '{"userId":1,"items":[{"type":"CARD_ASSIGNED","channel":"IN_APP","enabled":true}]}' "$BASE/me/notification-preferences"
echo "── Auth"
expect "không cookie"           401 "$BASE/me/notifications"
expect "refreshToken thay access" 401 -H "Cookie: accessToken=$MEMBER_REFRESH" "$BASE/me/notifications"
expect "Bearer hợp lệ"          200 -H "Authorization: Bearer $MEMBER_TOKEN" "$BASE/me/notifications/unread-count"
expect "Bull Board không token" 401 "$ORIGIN/queues"
expect "Bull Board dưới prefix" 404 "$BASE/queues"
echo "── Lộ field / header"
curl -s -b "$J/admin" "$BASE/me/notifications?limit=5" | grep -Eq 'recipientUserId|emailSentAt|"password"|refreshToken' && { echo "✗ lộ field nội bộ"; FAIL=$((FAIL+1)); } || echo "✓ không lộ field nội bộ"
curl -s -D "$J/h" -o /dev/null -b "$J/admin" "$BASE/me/notifications/unread-count"; grep -qi 'x-content-type-options: nosniff' "$J/h" && echo "✓ helmet nosniff" || { echo "✗ thiếu helmet"; FAIL=$((FAIL+1)); }
grep -qi 'set-cookie:.*httponly' "$J/login-member" 2>/dev/null; curl -s -D "$J/lh" -o /dev/null -H 'Content-Type: application/json' -d '{"email":"member@example.com","password":"wrong"}' "$BASE/auth/login"
curl -s -I -H 'Origin: http://evil.local' "$BASE/health" | grep -qi 'access-control-allow-origin: http://evil.local' && { echo "✗ CORS cho origin lạ"; FAIL=$((FAIL+1)); } || echo "✓ CORS từ chối origin lạ"
curl -s -I -H 'Origin: http://evil.local' "$ORIGIN/socket.io/?EIO=4&transport=polling" | grep -qi 'access-control-allow-origin: http://evil.local' && { echo "✗ socket.io CORS origin lạ"; FAIL=$((FAIL+1)); } || echo "✓ socket.io từ chối origin lạ"
echo "── XSS payload (FE kiểm tay: hiển thị text thuần, không alert) — dọn bằng npm run demo:reset"
expect "XSS title"              200 -b "$J/member" -X PUT -H 'Content-Type: application/json' -d '{"title":"<img src=x onerror=alert(1)>"}' "$BASE/cards/$CARD_ID"
expect "XSS comment"            201 -b "$J/member" -X POST -H 'Content-Type: application/json' -d '{"content":"<script>alert(1)</script> [x](javascript:alert(1)) @U-000001"}' "$BASE/cards/$CARD_ID/comments"
echo "── Socket không auth"
node scripts/socket-smoke.mjs 'eyJhbGciOiJIUzI1NiJ9.e30.x' 1 2>&1 | grep -q 'connect_error UNAUTHORIZED' && echo "✓ token giả → UNAUTHORIZED" || { echo "✗ socket token giả"; FAIL=$((FAIL+1)); }
SOCKET_BASE_URL="$ORIGIN" node -e "
const { io } = require('socket.io-client');
const s = io('$ORIGIN/notifications', { path: '/socket.io', transports: ['websocket'] });
s.on('connect', () => { console.log('connected'); process.exit(0); });
s.on('connect_error', (e) => { console.log('connect_error', e.message); process.exit(0); });
setTimeout(() => { console.log('timeout'); process.exit(0); }, 3000);
" 2>&1 | grep -q 'connect_error UNAUTHORIZED' && echo "✓ socket không token → UNAUTHORIZED" || { echo "✗ socket không token"; FAIL=$((FAIL+1)); }
echo "── Rate limit (cuối, khóa IP 60 s)"
codes=$(for i in $(seq 1 110); do curl -s -o /dev/null -w '%{http_code}\n' -b "$J/member" "$BASE/me/notifications/unread-count"; done | sort | uniq -c)
echo "$codes"; echo "$codes" | grep -q ' 429$' && echo "✓ có 429 (ThrottlerException)" || { echo "✗ không có 429"; FAIL=$((FAIL+1)); }
echo "── $FAIL lỗi"
exit $FAIL
