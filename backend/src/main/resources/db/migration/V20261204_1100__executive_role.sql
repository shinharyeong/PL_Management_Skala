-- 경영진(EXECUTIVE) 역할: 손익·조직 비교·소명 조회 전용(P&L Agent). 조직에 속하지 않는다.
-- 설계: docs/development/executive-pl-agent.md
ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check CHECK (role IN ('PLANNER', 'ORG_MANAGER', 'EXECUTIVE'));

ALTER TABLE app_user DROP CONSTRAINT app_user_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_check CHECK (
    (role = 'PLANNER' AND organization_id IS NULL)
    OR (role = 'ORG_MANAGER' AND organization_id IS NOT NULL)
    OR (role = 'EXECUTIVE' AND organization_id IS NULL));

-- 시연용 경영진 계정. 비밀번호는 서버 시작 시 APP_AUTH_INITIAL_PASSWORD로 채워진다(InitialPasswordInitializer).
INSERT INTO app_user (email, name, role) VALUES ('ceo@sk.com', '최경영 대표', 'EXECUTIVE')
ON CONFLICT (email) DO NOTHING;
