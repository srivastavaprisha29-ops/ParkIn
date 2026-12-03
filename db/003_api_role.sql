BEGIN;
CREATE ROLE parkin_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO parkin_api;
REVOKE ALL ON parking_spots, bookings, booking_requests FROM PUBLIC, parkin_api;
ALTER FUNCTION reserve_once(uuid,uuid,timestamptz,integer,uuid) SECURITY DEFINER;
ALTER FUNCTION reserve_once(uuid,uuid,timestamptz,integer,uuid) SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION cancel_booking(uuid,uuid) SECURITY DEFINER;
ALTER FUNCTION cancel_booking(uuid,uuid) SET search_path TO pg_catalog, public, pg_temp;
CREATE FUNCTION api_available(p_start timestamptz,p_hours integer)
RETURNS TABLE(id uuid,name text,area text,vehicle text,hourly_rate_paise integer,total_paise integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog, public, pg_temp AS $$
 SELECT s.id,s.name,s.area,s.vehicle,s.hourly_rate_paise,s.hourly_rate_paise*p_hours
 FROM public.parking_spots s WHERE s.active AND p_hours BETWEEN 1 AND 4 AND p_start>now()
 AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.spot_id=s.id AND b.status='reserved'
 AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,p_start+make_interval(hours=>p_hours),'[)'))
 ORDER BY s.id LIMIT 100
$$;
CREATE FUNCTION api_history(p_driver uuid) RETURNS SETOF bookings
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog, public, pg_temp AS $$
 SELECT * FROM public.bookings WHERE driver_id=p_driver ORDER BY created_at DESC LIMIT 100
$$;
REVOKE ALL ON FUNCTION api_available(timestamptz,integer),api_history(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api_available(timestamptz,integer),api_history(uuid),reserve_once(uuid,uuid,timestamptz,integer,uuid),cancel_booking(uuid,uuid) TO parkin_api;
COMMIT;
