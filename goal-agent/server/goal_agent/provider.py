"""OpenAI Responses의 실제 함수 호출을 LangGraph 실행에 연결한다."""
import json
from openai import AsyncOpenAI
from .config import Config
from llm_runtime import CallPolicy, ainvoke, DailyLimitExceeded


class ModelUnavailable(RuntimeError):
    """비밀이나 제공자 응답 원문을 노출하지 않는 모델 오류."""


class Provider:
    """서버 내부에서만 API 키를 보유하는 비저장 모델 호출기."""

    def __init__(self, config: Config):
        """모델 연결 설정을 보관한다.

        Args: config 검증한 서버 설정.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 네트워크·파일 접근 없음.
        """
        self.config = config

    async def generate(self, messages: list[dict], tools: list[dict]) -> dict:
        """등록 함수 중 다음 행동을 실제 모델이 선택하게 한다.

        Args: messages 현재 실행 문맥, tools 허용한 함수 스키마.
        Returns: 다음 입력용 items, 실제 calls, 사용량.
        Raises: ModelUnavailable: 키 없음·모델/연결/출력 실패.
        Side Effects: OpenAI 호출 한 번. store=false, 로그·파일 기록 없음.
        """
        if not self.config.api_key:
            raise ModelUnavailable("모델 API 키가 설정되지 않았습니다.")
        try:
            policy = CallPolicy(timeout_seconds=self.config.model_timeout_seconds, daily_limit=self.config.daily_call_limit)
            reply = await ainvoke(
                lambda: AsyncOpenAI(api_key=self.config.api_key, **policy.sdk_options()),
                lambda client: client.responses.create(model=self.config.model, input=messages, tools=tools,
                    tool_choice="required", parallel_tool_calls=False, max_output_tokens=6000,
                    reasoning={"effort": self.config.reasoning}, store=False,
                    include=["reasoning.encrypted_content"]),
                policy=policy, namespace="goal-agent", task="executive_tools", model=self.config.model,
                usage=lambda result: {"input_tokens": result.usage.input_tokens, "output_tokens": result.usage.output_tokens})
            if reply.status != "completed":
                raise ModelUnavailable("모델 응답이 끝나지 않았습니다. 질문을 나눠 다시 요청해 주세요.")
            items, calls = [], []
            for output in reply.output:
                item = output.model_dump(exclude_none=True)
                if item["type"] == "function_call":
                    args = json.loads(item["arguments"])
                    if not isinstance(args, dict):
                        raise ValueError("도구 인자는 객체여야 합니다.")
                    calls.append({"id": item["call_id"], "name": item["name"], "args": args})
                    items.append({k: item[k] for k in ("type", "id", "call_id", "name", "arguments") if k in item})
                elif item["type"] == "reasoning" and item.get("encrypted_content"):
                    items.append({"type": "reasoning", "id": item["id"], "summary": [], "encrypted_content": item["encrypted_content"]})
            if not calls:
                raise ModelUnavailable("모델이 실행 가능한 도구나 답변을 반환하지 않았습니다.")
            return {"items": items, "calls": calls, "usage": {"inputTokens": reply.usage.input_tokens, "outputTokens": reply.usage.output_tokens}}
        except DailyLimitExceeded:
            raise ModelUnavailable("오늘 AI 호출 한도에 도달했습니다.") from None
        except ModelUnavailable:
            raise
        except Exception as error:
            raise ModelUnavailable("모델 연결 또는 응답 처리에 실패했습니다. 이미 조회한 근거는 유지됩니다.") from None
