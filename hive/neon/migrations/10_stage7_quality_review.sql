-- TEST: independent quality reviews, without rewriting historical jobs.
CREATE TABLE IF NOT EXISTS hive.job_quality_review (
 job_id uuid NOT NULL REFERENCES hive.jobs(id),
 evaluator_version text NOT NULL,
 source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{32}$'),
 evaluation jsonb NOT NULL CHECK (jsonb_typeof(evaluation)='object'),
 reviewed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(job_id,evaluator_version,source_hash)
);
REVOKE ALL ON hive.job_quality_review FROM PUBLIC;
GRANT SELECT ON hive.job_quality_review TO hive_console_ro;
