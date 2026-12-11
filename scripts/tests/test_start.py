"""시작 스크립트의 입력 처리는 실제 Compose 설정 해석으로, 실행·DB는 대역으로 검증한다."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]


class StartTests(unittest.TestCase):
    def test_special_password_is_literal_and_env_is_not_executed(self):
        docker = shutil.which("docker")
        if not docker:
            self.skipTest("Docker Compose CLI가 필요함(데몬 불필요)")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "scripts").mkdir()
            shutil.copy(ROOT / "scripts/start.sh", root / "scripts/start.sh")
            (root / "bin").mkdir()
            # 컨테이너를 만들지 않고 설정 해석만 실제 Compose CLI를 사용한다.
            stub = root / "bin/docker"
            stub.write_text(f'''#!{sys.executable}
import json, os, subprocess, sys
from pathlib import Path
a=sys.argv[1:]
if a[:2] == ["volume", "inspect"]: sys.exit(1)
if a[:2] == ["compose", "config"]:
 r=subprocess.run([os.environ["REAL_DOCKER"], "compose", "config", "--format", "json"], capture_output=True, text=True)
 if r.returncode: sys.exit(r.returncode)
 # config JSON은 재사용을 위해 $를 $$로 이스케이프한다. 보간에 사용한 실제 값도 확인한다.
 e=subprocess.run([os.environ["REAL_DOCKER"], "compose", "config", "--environment"], capture_output=True, text=True, check=True)
 values=dict(line.split("=",1) for line in e.stdout.splitlines() if "=" in line)
 Path("resolved.json").write_text(json.dumps({{"PASSWORD":values["APP_AUTH_INITIAL_PASSWORD"]}}))
elif a[:3] == ["compose", "exec", "-T"]:
 assert "sh" in a and '"$POSTGRES_USER"' in a[-1]
 print("1")
elif a[:2] == ["compose", "port"]: print("127.0.0.1:5173")
''')
            stub.chmod(0o700)
            (root / "compose.yaml").write_text('services:\n  app:\n    image: example\n    environment:\n      PASSWORD: ${APP_AUTH_INITIAL_PASSWORD}\n')
            env = {**os.environ, "PATH":str(root / "bin") + os.pathsep + os.environ["PATH"], "REAL_DOCKER":docker}
            env.pop("APP_AUTH_INITIAL_PASSWORD", None)
            for password in ("demo$word123", "a;b&c!123", "p$(>owned)123"):
                (root / ".env").unlink(missing_ok=True)
                result = subprocess.run(["bash", "scripts/start.sh"], cwd=root, env=env,
                    input=f"\n\n{password}\n\n1\n", capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                resolved = json.loads((root / "resolved.json").read_text())
                self.assertEqual(resolved["PASSWORD"], password)
                self.assertNotIn(password, result.stdout)
                self.assertEqual((root / ".env").stat().st_mode & 0o777, 0o600)
                self.assertFalse((root / "owned").exists())


if __name__ == "__main__": unittest.main()
