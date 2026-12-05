BEGIN;
CREATE OR REPLACE FUNCTION public.listing_eligible(p_spot uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.parking_spots s LEFT JOIN public.facilities f ON f.id=s.facility_id
 WHERE s.id=p_spot AND s.moderation_status='approved' AND (s.facility_id IS NULL OR f.moderation_status='approved')
 AND NOT EXISTS(SELECT 1 FROM public.account_roles a WHERE a.actor_id=s.owner_id AND a.suspended))
$$;
CREATE OR REPLACE FUNCTION public.enforce_listing_moderation() RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE fid uuid; oid uuid; approved text; enabled boolean; blocked boolean;
BEGIN
 IF TG_OP='UPDATE' THEN
 IF NEW.ends_at<=OLD.ends_at AND NEW.spot_id=OLD.spot_id AND NEW.starts_at=OLD.starts_at AND NOT (OLD.hold_expires_at IS NOT NULL AND NEW.hold_expires_at IS NULL) THEN RETURN NEW; END IF;
 END IF;
 SELECT facility_id,owner_id,moderation_status,active INTO fid,oid,approved,enabled FROM public.parking_spots WHERE id=NEW.spot_id FOR SHARE;
 IF NOT FOUND OR approved<>'approved' OR NOT enabled THEN RAISE EXCEPTION 'Listing unavailable' USING ERRCODE='22023'; END IF;
 IF fid IS NOT NULL THEN
 SELECT moderation_status INTO approved FROM public.facilities WHERE id=fid FOR SHARE;
 IF NOT FOUND OR approved<>'approved' THEN RAISE EXCEPTION 'Listing unavailable' USING ERRCODE='22023'; END IF;
 END IF;
 SELECT suspended INTO blocked FROM public.account_roles WHERE actor_id=oid FOR SHARE;
 IF blocked IS TRUE THEN RAISE EXCEPTION 'Listing unavailable' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
COMMIT;
