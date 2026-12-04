BEGIN;
ALTER TABLE facilities ADD COLUMN moderation_status text NOT NULL DEFAULT 'pending' CHECK(moderation_status IN ('pending','approved','suspended','rejected'));
ALTER TABLE parking_spots ADD COLUMN moderation_status text NOT NULL DEFAULT 'pending' CHECK(moderation_status IN ('pending','approved','suspended','rejected'));
-- Preserve development fixtures and existing inventory without asserting verification.
UPDATE facilities SET moderation_status='approved';
UPDATE parking_spots SET moderation_status='approved';
CREATE FUNCTION listing_eligible(p_spot uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.parking_spots s LEFT JOIN public.facilities f ON f.id=s.facility_id WHERE s.id=p_spot AND s.moderation_status='approved' AND (s.facility_id IS NULL OR f.moderation_status='approved'))
$$;
CREATE FUNCTION enforce_listing_moderation() RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE fid uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
 IF NEW.ends_at<=OLD.ends_at AND NEW.spot_id=OLD.spot_id AND NEW.starts_at=OLD.starts_at AND NOT (OLD.hold_expires_at IS NOT NULL AND NEW.hold_expires_at IS NULL) THEN RETURN NEW; END IF;
 END IF;
 SELECT facility_id INTO fid FROM public.parking_spots WHERE id=NEW.spot_id FOR SHARE;
 IF fid IS NOT NULL THEN PERFORM 1 FROM public.facilities WHERE id=fid FOR SHARE; END IF;
 IF NOT public.listing_eligible(NEW.spot_id) THEN RAISE EXCEPTION 'Listing unavailable' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER enforce_moderation BEFORE INSERT OR UPDATE OF starts_at,ends_at,spot_id,hold_expires_at ON bookings FOR EACH ROW EXECUTE FUNCTION enforce_listing_moderation();
CREATE FUNCTION admin_moderate_listing(p_actor uuid,p_kind text,p_id uuid,p_status text,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.account_roles WHERE actor_id=p_actor AND role='admin' AND NOT suspended FOR SHARE) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_status NOT IN ('approved','suspended','rejected','pending') OR length(trim(coalesce(p_reason,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'invalid moderation' USING ERRCODE='22023'; END IF;
 IF p_kind='facility' THEN UPDATE public.facilities SET moderation_status=p_status WHERE id=p_id RETURNING to_jsonb(facilities) INTO result;
 ELSIF p_kind='spot' THEN UPDATE public.parking_spots SET moderation_status=p_status WHERE id=p_id RETURNING to_jsonb(parking_spots) INTO result;
 END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'listing unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO public.admin_audit(actor_id,target_id,action,details) VALUES(p_actor,p_id,'listing_moderation',jsonb_build_object('kind',p_kind,'status',p_status,'reason',p_reason));
 RETURN result;
END $$;
CREATE FUNCTION admin_listing_queue(p_actor uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 IF public.account_access(p_actor) <> '{"role":"admin","suspended":false}'::jsonb THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('facilities',coalesce((SELECT jsonb_agg(to_jsonb(f)) FROM (SELECT * FROM public.facilities WHERE moderation_status='pending' ORDER BY id LIMIT 100) f),'[]'::jsonb),'spots',coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT * FROM public.parking_spots WHERE moderation_status='pending' ORDER BY id LIMIT 100) s),'[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION api_available(p_start timestamptz,p_hours integer)
RETURNS TABLE(id uuid,name text,area text,vehicle text,hourly_rate_paise integer,total_paise integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.name,s.area,s.vehicle,s.hourly_rate_paise,s.hourly_rate_paise*p_hours
 FROM public.parking_spots s WHERE s.active AND public.listing_eligible(s.id) AND p_hours BETWEEN 1 AND 4 AND p_start>now()
 AND public.facility_open(s.facility_id,p_start,p_start+make_interval(hours=>p_hours))
 AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.spot_id=s.id AND b.status='reserved'
 AND (b.hold_expires_at IS NULL OR b.hold_expires_at>now())
 AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,p_start+make_interval(hours=>p_hours),'[)'))
 ORDER BY s.id LIMIT 100
$$;

REVOKE ALL ON FUNCTION listing_eligible(uuid),enforce_listing_moderation(),admin_moderate_listing(uuid,text,uuid,text,text),admin_listing_queue(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_moderate_listing(uuid,text,uuid,text,text),admin_listing_queue(uuid) TO parkin_api;
COMMIT;
