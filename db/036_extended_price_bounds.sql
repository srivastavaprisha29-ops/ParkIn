BEGIN;
CREATE OR REPLACE FUNCTION public.extended_quote(p_spot uuid,p_start timestamptz,p_unit text,p_count integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE s public.parking_spots; finish timestamptz; rate integer;
BEGIN
 IF p_start IS NULL OR p_start<=now() OR p_count IS NULL OR p_count<1 OR p_unit IS NULL OR p_unit NOT IN ('day','month') OR (p_unit='day' AND p_count>30) OR (p_unit='month' AND p_count>3) THEN RAISE EXCEPTION 'Invalid duration' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM public.parking_spots WHERE id=p_spot AND active;
 IF NOT FOUND OR NOT public.listing_eligible(p_spot) THEN RAISE EXCEPTION 'Spot unavailable' USING ERRCODE='22023'; END IF;
 IF p_unit='day' THEN finish:=p_start+make_interval(hours=>24*p_count);rate:=s.daily_rate_paise;
 ELSE finish:=((p_start AT TIME ZONE 'Asia/Kolkata')+make_interval(months=>p_count)) AT TIME ZONE 'Asia/Kolkata';rate:=s.monthly_rate_paise; END IF;
 IF rate IS NULL THEN RAISE EXCEPTION 'Rate not configured' USING ERRCODE='22023'; END IF;
 IF rate::bigint*p_count>2147483647 THEN RAISE EXCEPTION 'Total exceeds supported price' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('spot_id',p_spot,'starts_at',p_start,'ends_at',finish,'unit',p_unit,'count',p_count,'unit_rate_paise',rate,'total_paise',rate*p_count,'bookable',false,'quote_only',true);
END $$;
CREATE OR REPLACE FUNCTION public.search_extended(p_start timestamptz,p_unit text,p_count integer,p_query text,p_vehicle text,p_budget integer) RETURNS TABLE(id uuid,name text,area text,vehicle text,ends_at timestamptz,unit_rate_paise integer,total_paise integer) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE finish timestamptz;
BEGIN
 IF p_start IS NULL OR p_start<=now() OR p_unit IS NULL OR p_unit NOT IN ('day','month') OR p_count IS NULL OR p_count<1 OR (p_unit='day' AND p_count>30) OR (p_unit='month' AND p_count>3) THEN RAISE EXCEPTION 'Invalid duration' USING ERRCODE='22023'; END IF;
 finish:=CASE WHEN p_unit='day' THEN p_start+make_interval(hours=>24*p_count) ELSE ((p_start AT TIME ZONE 'Asia/Kolkata')+make_interval(months=>p_count)) AT TIME ZONE 'Asia/Kolkata' END;
 RETURN QUERY SELECT s.id,s.name,s.area,s.vehicle,finish,r.rate,CASE WHEN r.rate::bigint*p_count<=2147483647 THEN (r.rate::bigint*p_count)::integer END FROM public.parking_spots s
 CROSS JOIN LATERAL (SELECT CASE WHEN p_unit='day' THEN s.daily_rate_paise ELSE s.monthly_rate_paise END AS rate) r
 WHERE s.active AND r.rate IS NOT NULL AND public.listing_eligible(s.id)
 AND (p_query IS NULL OR strpos(lower(s.name||' '||s.area),lower(p_query))>0)
 AND (p_vehicle IS NULL OR s.vehicle=p_vehicle) AND r.rate::bigint*p_count<=2147483647 AND (p_budget IS NULL OR r.rate::bigint*p_count<=p_budget)
 AND public.facility_open(s.facility_id,p_start,finish)
 AND NOT EXISTS(SELECT 1 FROM public.bookings b WHERE b.spot_id=s.id AND b.status='reserved' AND (b.hold_expires_at IS NULL OR b.hold_expires_at>now()) AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,finish,'[)'))
 ORDER BY r.rate,s.id LIMIT 100;
END $$;
COMMIT;
