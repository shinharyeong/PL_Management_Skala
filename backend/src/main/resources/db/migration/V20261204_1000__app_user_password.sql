-- 이메일 인증코드 로그인을 이메일(아이디)·비밀번호 로그인으로 바꾼다.
-- BCrypt 해시만 저장한다(원문 저장 없음). 비어 있는 계정은 로그인할 수 없으며,
-- 서버 시작 시 APP_AUTH_INITIAL_PASSWORD가 있으면 비밀번호 없는 활성 계정에 초기 비밀번호를 넣는다.
ALTER TABLE app_user ADD COLUMN password_hash varchar(100);

COMMENT ON COLUMN app_user.password_hash IS 'BCrypt 비밀번호 해시. NULL이면 비밀번호 로그인 불가';
