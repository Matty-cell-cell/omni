-- Replaced or removed profile images (avatars, banners, server and group icons) are queued
-- for deletion. The storage-gc job checks that nothing still uses a key before deleting it.

CREATE FUNCTION queue_replaced_image(old_key text, new_key text) RETURNS void AS $$
BEGIN
  IF old_key IS NOT NULL AND old_key IS DISTINCT FROM new_key THEN
    INSERT INTO storage_gc(key) VALUES (old_key)
      ON CONFLICT (key) DO UPDATE SET queued_at = LEAST(storage_gc.queued_at, now());
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION users_image_gc() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM queue_replaced_image(OLD.avatar_key, NULL);
    PERFORM queue_replaced_image(OLD.banner_key, NULL);
    RETURN OLD;
  END IF;
  PERFORM queue_replaced_image(OLD.avatar_key, NEW.avatar_key);
  PERFORM queue_replaced_image(OLD.banner_key, NEW.banner_key);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_image_gc AFTER UPDATE OF avatar_key, banner_key OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION users_image_gc();

CREATE FUNCTION servers_image_gc() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM queue_replaced_image(OLD.icon_key, NULL);
    PERFORM queue_replaced_image(OLD.banner_key, NULL);
    RETURN OLD;
  END IF;
  PERFORM queue_replaced_image(OLD.icon_key, NEW.icon_key);
  PERFORM queue_replaced_image(OLD.banner_key, NEW.banner_key);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER servers_image_gc AFTER UPDATE OF icon_key, banner_key OR DELETE ON servers
  FOR EACH ROW EXECUTE FUNCTION servers_image_gc();

CREATE FUNCTION channels_image_gc() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM queue_replaced_image(OLD.icon_key, NULL);
    RETURN OLD;
  END IF;
  PERFORM queue_replaced_image(OLD.icon_key, NEW.icon_key);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER channels_image_gc AFTER UPDATE OF icon_key OR DELETE ON channels
  FOR EACH ROW EXECUTE FUNCTION channels_image_gc();

CREATE INDEX storage_gc_due ON storage_gc(queued_at);
