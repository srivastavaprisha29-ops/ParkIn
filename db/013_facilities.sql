BEGIN;
CREATE TABLE facilities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 address text NOT NULL CHECK(length(trim(address)) BETWEEN 1 AND 240),
 amenities text[] NOT NULL DEFAULT '{}' CHECK(amenities <@ ARRAY['covered','ev','accessible','security']::text[]),
 UNIQUE(id,owner_id)
);
ALTER TABLE public.parking_spots ADD COLUMN facility_id uuid;
ALTER TABLE public.parking_spots ADD FOREIGN KEY(facility_id,owner_id) REFERENCES facilities(id,owner_id);
CREATE TABLE facility_hours (
 facility_id uuid REFERENCES facilities(id) ON DELETE CASCADE,
 weekday integer CHECK(weekday BETWEEN 1 AND 7),
 opens_minute integer NOT NULL CHECK(opens_minute BETWEEN 0 AND 1439),
 closes_minute integer NOT NULL CHECK(closes_minute BETWEEN 1 AND 1440 AND closes_minute>opens_minute),
 PRIMARY KEY(facility_id,weekday)
);
REVOKE ALL ON facilities,facility_hours FROM PUBLIC,parkin_api;
CREATE FUNCTION owner_create_facility(p_owner uuid,p_name text,p_address text,p_amenities text[]) RETURNS facilities
LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 INSERT INTO public.facilities(owner_id,name,address,amenities) VALUES(p_owner,p_name,p_address,p_amenities) RETURNING *
$$;
CREATE FUNCTION owner_facilities(p_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(f)||jsonb_build_object('capacity',(SELECT count(*) FROM public.parking_spots s WHERE s.facility_id=f.id),'hours',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.weekday),'[]'::jsonb) FROM public.facility_hours h WHERE h.facility_id=f.id)) ORDER BY f.name,f.id),'[]'::jsonb) FROM public.facilities f WHERE f.owner_id=p_owner
$$;
CREATE FUNCTION owner_assign_spot(p_owner uuid,p_spot uuid,p_facility uuid) RETURNS parking_spots
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE s public.parking_spots;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.facilities WHERE id=p_facility AND owner_id=p_owner) THEN RAISE EXCEPTION 'Facility unavailable' USING ERRCODE='22023'; END IF;
 UPDATE public.parking_spots SET facility_id=p_facility WHERE id=p_spot AND owner_id=p_owner RETURNING * INTO s;
 IF NOT FOUND THEN RAISE EXCEPTION 'Spot unavailable' USING ERRCODE='22023'; END IF;
 RETURN s;
END $$;
CREATE FUNCTION owner_set_hours(p_owner uuid,p_facility uuid,p_day integer,p_open integer,p_close integer) RETURNS facility_hours
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE h public.facility_hours;
BEGIN
 PERFORM 1 FROM public.facilities WHERE id=p_facility AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Facility unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO public.facility_hours VALUES(p_facility,p_day,p_open,p_close)
 ON CONFLICT(facility_id,weekday) DO UPDATE SET opens_minute=excluded.opens_minute,closes_minute=excluded.closes_minute RETURNING * INTO h;
 RETURN h;
END $$;
REVOKE ALL ON FUNCTION owner_create_facility(uuid,text,text,text[]),owner_facilities(uuid),owner_assign_spot(uuid,uuid,uuid),owner_set_hours(uuid,uuid,integer,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_create_facility(uuid,text,text,text[]),owner_facilities(uuid),owner_assign_spot(uuid,uuid,uuid),owner_set_hours(uuid,uuid,integer,integer,integer) TO parkin_api;
COMMIT;
