-- ============================================================
-- 0013_ios_app.sql
-- 목적: iOS 앱의 Apple 로그인, 계정 삭제 때 외부 연결 끊기, 찜한 책 앱 알림
-- 적용: API를 배포하기 전에 psql로 직접 실행. 추가만 하며 다시 실행해도 안전하다.
-- 되돌리기: 이전 API는 이 표들을 모르므로 그대로 두어도 된다(docs/ios-server.md).
-- user_id 열을 두지 않는다. 기기는 로그인 세션에, Apple 토큰은 로그인 연결에 묶여 함께 지워진다.
-- ============================================================

-- 외래 키를 만들 때 로그인 표 두 개를 잠깐 잠근다. 오래 열린 쓰기가 있으면 로그인이 함께 밀리므로
-- 3초만 기다린다. 'lock timeout'으로 멈추면 아무 때나 처음부터 다시 실행한다.
SET lock_timeout = '3s';

-- 계정 삭제 때 Apple 연결을 끊기 위한 토큰. 암호문만 저장한다.
CREATE TABLE IF NOT EXISTS nearbook.apple_refresh_tokens (
  identity_id integer PRIMARY KEY REFERENCES nearbook.auth_identities(id) ON DELETE CASCADE,
  token_encrypted text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 이미 쓴 로그인 토큰의 nonce 해시. 토큰이 만료되면 지운다.
CREATE TABLE IF NOT EXISTS nearbook.auth_used_nonces (
  nonce_hash char(64) PRIMARY KEY,
  expires_at timestamptz NOT NULL
);

-- 계정은 지웠지만 아직 끝나지 않은 외부 연결 끊기. 성공하거나 7일이 지나면 지운다.
CREATE TABLE IF NOT EXISTS nearbook.provider_unlink_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider varchar(32) NOT NULL,
  provider_user_id varchar(128) NOT NULL,
  secret_encrypted text,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- APNs 기기. 로그인 세션 하나에 기기 하나, 토큰 하나는 한 세션에만 있다.
CREATE TABLE IF NOT EXISTS nearbook.ios_devices (
  session_id uuid PRIMARY KEY REFERENCES nearbook.auth_sessions(id) ON DELETE CASCADE,
  token varchar(512) NOT NULL UNIQUE,
  environment varchar(16) NOT NULL CHECK (environment IN ('production', 'sandbox')),
  registered_at timestamptz NOT NULL DEFAULT now()
);

-- 메일이 닿지 않아 푸시(앱 알림, 웹 푸시)만 받는 회원의 책을 언제 확인했는지. 오래 못 본 책부터 확인하고
-- looked_up_at으로 오늘 더 조회한 수를 센다. 빌릴 수 있는데 알리지 못한 책은 retry_first로 다음 날 먼저 본다. 회원 정보는 없고 90일이 지나면 지운다.
CREATE TABLE IF NOT EXISTS nearbook.wishlist_push_checks (
  isbn varchar(20) NOT NULL,
  library_id integer NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  looked_up_at timestamptz,
  retry_first boolean NOT NULL DEFAULT false,
  PRIMARY KEY (isbn, library_id)
);

-- 새 표는 로그인 세션 표에 쓸 수 있는 역할(API)만 쓴다.
DO $$
DECLARE
  target text;
  role_name text;
BEGIN
  FOREACH target IN ARRAY ARRAY['apple_refresh_tokens', 'auth_used_nonces', 'provider_unlink_jobs', 'ios_devices', 'wishlist_push_checks'] LOOP
    EXECUTE format('REVOKE ALL ON nearbook.%I FROM PUBLIC', target);
    FOR role_name IN
      SELECT DISTINCT r.rolname
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(c.relacl) a
      JOIN pg_roles r ON r.oid = a.grantee
      WHERE c.oid = 'nearbook.auth_sessions'::regclass AND a.privilege_type = 'INSERT'
    LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON nearbook.%I TO %I', target, role_name);
    END LOOP;
  END LOOP;
END $$;

RESET lock_timeout;
