-- Another provider answers contact searches now, so everybody without an email can be searched again.
-- The two dates stay: they keep a preview from paying twice for a person.
UPDATE "person" SET "contactClues" = NULL, "contactMatched" = NULL WHERE "email" IS NULL;
