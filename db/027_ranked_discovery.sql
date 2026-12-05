BEGIN;
CREATE FUNCTION public.search_parking(p_start timestamptz,p_hours integer,p_query text,p_vehicle text,p_budget integer,p_amenity text)
RETURNS TABLE(id uuid,name text,area text,vehicle text,hourly_rate_paise integer,total_paise integer,amenities text[],facility_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.name,s.area,s.vehicle,s.hourly_rate_paise,s.hourly_rate_paise*p_hours,coalesce(f.amenities,ARRAY[]::text[]),f.name
 FROM public.parking_spots s LEFT JOIN public.facilities f ON f.id=s.facility_id
 WHERE s.active AND public.listing_eligible(s.id) AND p_hours BETWEEN 1 AND 4 AND p_start>now()
 AND NOT EXISTS(SELECT 1 FROM public.account_roles a WHERE a.actor_id=s.owner_id AND a.suspended)
 AND (p_query IS NULL OR strpos(lower(s.name||' '||s.area||' '||coalesce(f.name,'')),lower(p_query))>0)
 AND (p_vehicle IS NULL OR s.vehicle=p_vehicle)
 AND (p_budget IS NULL OR s.hourly_rate_paise*p_hours<=p_budget)
 AND (p_amenity IS NULL OR p_amenity=ANY(f.amenities))
 AND public.facility_open(s.facility_id,p_start,p_start+make_interval(hours=>p_hours))
 AND NOT EXISTS(SELECT 1 FROM public.bookings b WHERE b.spot_id=s.id AND b.status='reserved'
 AND (b.hold_expires_at IS NULL OR b.hold_expires_at>now())
 AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,p_start+make_interval(hours=>p_hours),'[)'))
 ORDER BY s.hourly_rate_paise,s.id LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.search_parking(timestamptz,integer,text,text,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_parking(timestamptz,integer,text,text,integer,text) TO parkin_api;
COMMIT;
