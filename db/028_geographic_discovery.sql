BEGIN;
ALTER TABLE facilities ADD COLUMN latitude double precision, ADD COLUMN longitude double precision, ADD CONSTRAINT facility_coordinates CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180));
CREATE FUNCTION public.owner_set_location(p_owner uuid,p_facility uuid,p_lat double precision,p_lon double precision) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR NOT (p_lat BETWEEN -90 AND 90 AND p_lon BETWEEN -180 AND 180) THEN RAISE EXCEPTION 'Invalid coordinates' USING ERRCODE='22023'; END IF;
 UPDATE public.facilities SET latitude=p_lat,longitude=p_lon WHERE id=p_facility AND owner_id=p_owner RETURNING jsonb_build_object('id',id,'latitude',latitude,'longitude',longitude) INTO result;
 IF result IS NULL THEN RAISE EXCEPTION 'Facility unavailable' USING ERRCODE='22023'; END IF; RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.owner_set_location(uuid,uuid,double precision,double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_set_location(uuid,uuid,double precision,double precision) TO parkin_api;
CREATE FUNCTION public.search_parking_geo(p_start timestamptz,p_hours integer,p_query text,p_vehicle text,p_budget integer,p_amenity text,p_lat double precision,p_lon double precision,p_radius double precision)
RETURNS TABLE(id uuid,name text,area text,vehicle text,hourly_rate_paise integer,total_paise integer,amenities text[],facility_name text,latitude double precision,longitude double precision,distance_km double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.name,s.area,s.vehicle,s.hourly_rate_paise,s.hourly_rate_paise*p_hours,coalesce(f.amenities,ARRAY[]::text[]),f.name,f.latitude,f.longitude,d.km
 FROM public.parking_spots s LEFT JOIN public.facilities f ON f.id=s.facility_id
 CROSS JOIN LATERAL (SELECT CASE WHEN p_lat IS NOT NULL AND p_lon IS NOT NULL AND f.latitude IS NOT NULL THEN 6371.0088*2*asin(sqrt(least(1.0,greatest(0.0,power(sin(radians(f.latitude-p_lat)/2),2)+cos(radians(p_lat))*cos(radians(f.latitude))*power(sin(radians(f.longitude-p_lon)/2),2))))) END AS km) d
 WHERE (p_radius IS NULL OR d.km<=p_radius) AND s.active AND public.listing_eligible(s.id) AND p_hours BETWEEN 1 AND 4 AND p_start>now()
 AND NOT EXISTS(SELECT 1 FROM public.account_roles a WHERE a.actor_id=s.owner_id AND a.suspended)
 AND (p_query IS NULL OR strpos(lower(s.name||' '||s.area||' '||coalesce(f.name,'')),lower(p_query))>0)
 AND (p_vehicle IS NULL OR s.vehicle=p_vehicle)
 AND (p_budget IS NULL OR s.hourly_rate_paise*p_hours<=p_budget)
 AND (p_amenity IS NULL OR p_amenity=ANY(f.amenities))
 AND public.facility_open(s.facility_id,p_start,p_start+make_interval(hours=>p_hours))
 AND NOT EXISTS(SELECT 1 FROM public.bookings b WHERE b.spot_id=s.id AND b.status='reserved'
 AND (b.hold_expires_at IS NULL OR b.hold_expires_at>now())
 AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,p_start+make_interval(hours=>p_hours),'[)'))
 ORDER BY CASE WHEN p_lat IS NOT NULL THEN d.km END NULLS LAST,s.hourly_rate_paise,s.id LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.search_parking_geo(timestamptz,integer,text,text,integer,text,double precision,double precision,double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_parking_geo(timestamptz,integer,text,text,integer,text,double precision,double precision,double precision) TO parkin_api;
COMMIT;
