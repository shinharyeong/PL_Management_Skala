-- 전사 소명 인사이트: 기간(최근 3개월·최근 6개월·올해 전체)별 신호를 따로 저장한다. 추가·변경만 하고 기존 데이터는 유지한다.
ALTER TABLE insight_signal ADD COLUMN IF NOT EXISTS window_key VARCHAR(10) NOT NULL DEFAULT 'year';   -- '3m' | '6m' | 'year'
ALTER TABLE insight_signal DROP CONSTRAINT IF EXISTS insight_signal_master_id_signal_type_group_key_key;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'insight_signal_master_window_type_group_key') THEN
        ALTER TABLE insight_signal ADD CONSTRAINT insight_signal_master_window_type_group_key UNIQUE (master_id, window_key, signal_type, group_key);
    END IF;
END $$;
DROP INDEX IF EXISTS insight_signal_master_idx;
CREATE INDEX IF NOT EXISTS insight_signal_master_window_idx ON insight_signal (master_id, window_key) WHERE superseded_by IS NULL;
