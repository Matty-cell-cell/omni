-- The media server's session id for the connection a voice state belongs to. A reconnect
-- creates a new session; "left" events for the old one must not clear the new state.
ALTER TABLE voice_states ADD COLUMN participant_sid text;
