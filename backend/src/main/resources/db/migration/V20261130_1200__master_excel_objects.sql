-- Each immutable master owns one persisted workbook; legacy masters are materialized via POST /file.
ALTER TABLE master_version ADD COLUMN file_object_key varchar(100) REFERENCES stored_object(object_key);
ALTER TABLE annual_master ADD COLUMN file_object_key varchar(100) REFERENCES stored_object(object_key);
