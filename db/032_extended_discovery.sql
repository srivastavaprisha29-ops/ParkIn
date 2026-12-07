BEGIN;
CREATE FUNCTION public.search_extended(p_start timestamptz,p_unit text,p_count integer,p_query text,p_vehicle text,p_budget integer) RETURNS TABLE(id uuid,name text,area text,vehicle text,ends_at timestamptz,unit_rate_paise integer,total_paise integer) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE finish timestamptz;
BEGIN
 IF p_start IS NULL OR p_start<=now() OR p_unit IS NULL OR p_unit NOT IN ('day','month') OR p_count IS NULL OR p_count<1 OR (p_unit='day' AND p_count>30) OR (p_unit='month' AND p_count>3) THEN RAISE EXCEPTION 'Invalid duration' USING ERRCODE='22023'; END IF;
 finish:=CASE WHEN p_unit='day' THEN p_start+make_interval(hours=>24*p_count) ELSE ((p_start AT TIME ZONE 'Asia/Kolkata')+make_interval(months=>p_count)) AT TIME ZONE 'Asia/Kolkata' END;
 RETURN QUERY SELECT s.id,s.name,s.area,s.vehicle,finish,r.rate,r.rate*p_count FROM public.parking_spots s
 CROSS JOIN LATERAL (SELECT CASE WHEN p_unit='day' THEN s.daily_rate_paise ELSE s.monthly_rate_paise END AS rate) r
 WHERE s.active AND r.rate IS NOT NULL AND public.listing_eligible(s.id)
 AND (p_query IS NULL OR strpos(lower(s.name||' '||s.area),lower(p_query))>0)
 AND (p_vehicle IS NULL OR s.vehicle=p_vehicle) AND (p_budget IS NULL OR r.rate*p_count<=p_budget)
 AND public.facility_open(s.facility_id,p_start,finish)
 AND NOT EXISTS(SELECT 1 FROM public.bookings b WHERE b.spot_id=s.id AND b.status='reserved' AND (b.hold_expires_at IS NULL OR b.hold_expires_at>now()) AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,finish,'[)'))
 ORDER BY r.rate,s.id LIMIT 100;
END $$;
REVOKE ALL ON FUNCTION public.search_extended(timestamptz,text,integer,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_extended(timestamptz,text,integer,text,text,integer) TO parkin_api;
COMMIT;
