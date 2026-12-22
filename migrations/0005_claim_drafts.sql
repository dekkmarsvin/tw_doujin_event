-- What a circle writes while its claim waits for review; approval publishes and clears it.
ALTER TABLE circle_claims ADD COLUMN draft_fields_json TEXT;
