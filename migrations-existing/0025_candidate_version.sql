ALTER TABLE activities ADD COLUMN candidate_version INTEGER NOT NULL DEFAULT 0 CHECK(candidate_version>=0);
CREATE TRIGGER candidates_version_insert AFTER INSERT ON candidates
BEGIN UPDATE activities SET candidate_version=candidate_version+1 WHERE id='byob'; END;
CREATE TRIGGER candidates_version_update AFTER UPDATE ON candidates
BEGIN UPDATE activities SET candidate_version=candidate_version+1 WHERE id='byob'; END;
CREATE TRIGGER candidates_version_delete AFTER DELETE ON candidates
BEGIN UPDATE activities SET candidate_version=candidate_version+1 WHERE id='byob'; END;
