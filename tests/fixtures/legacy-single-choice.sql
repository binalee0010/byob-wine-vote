INSERT INTO participants VALUES('guest','Guest','guest');
INSERT INTO candidates(id,number,name,object_key,content_type,request_id) VALUES('old-wine',1,'Old wine','','','old-request');
UPDATE activities SET voting_method='winner',status='open',started_at='2025-01-01T00:00:00Z' WHERE id='byob';
INSERT INTO answers VALUES('byob','guest','{"candidateId":"old-wine"}','2025-01-01T00:01:00Z');
