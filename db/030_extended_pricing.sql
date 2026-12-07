BEGIN;
ALTER TABLE public.parking_spots ADD COLUMN daily_rate_paise integer CHECK(daily_rate_paise BETWEEN 0 AND 100000000), ADD COLUMN monthly_rate_paise integer CHECK(monthly_rate_paise BETWEEN 0 AND 100000000);
CREATE FUNCTION public.owner_set_extended_rates(p_owner uuid,p_spot uuid,p_daily integer,p_monthly integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE s public.parking_spots;
BEGIN
 IF (p_daily IS NOT NULL AND p_daily NOT BETWEEN 0 AND 100000000) OR (p_monthly IS NOT NULL AND p_monthly NOT BETWEEN 0 AND 100000000) THEN RAISE EXCEPTION 'Invalid rate' USING ERRCODE='22023'; END IF;
 UPDATE public.parking_spots SET daily_rate_paise=p_daily,monthly_rate_paise=p_monthly WHERE id=p_spot AND owner_id=p_owner RETURNING * INTO s;
 IF NOT FOUND THEN RAISE EXCEPTION 'Spot unavailable' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('id',s.id,'daily_rate_paise',s.daily_rate_paise,'monthly_rate_paise',s.monthly_rate_paise);
END $$;
CREATE FUNCTION public.extended_quote(p_spot uuid,p_start timestamptz,p_unit text,p_count integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE s public.parking_spots; finish timestamptz; rate integer;
BEGIN
 IF p_start IS NULL OR p_start<=now() OR p_count IS NULL OR p_count<1 OR p_unit IS NULL OR p_unit NOT IN ('day','month') OR (p_unit='day' AND p_count>30) OR (p_unit='month' AND p_count>3) THEN RAISE EXCEPTION 'Invalid duration' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM public.parking_spots WHERE id=p_spot AND active;
 IF NOT FOUND OR NOT public.listing_eligible(p_spot) THEN RAISE EXCEPTION 'Spot unavailable' USING ERRCODE='22023'; END IF;
 IF p_unit='day' THEN finish:=p_start+make_interval(hours=>24*p_count);rate:=s.daily_rate_paise;
 ELSE finish:=((p_start AT TIME ZONE 'Asia/Kolkata')+make_interval(months=>p_count)) AT TIME ZONE 'Asia/Kolkata';rate:=s.monthly_rate_paise; END IF;
 IF rate IS NULL THEN RAISE EXCEPTION 'Rate not configured' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('spot_id',p_spot,'starts_at',p_start,'ends_at',finish,'unit',p_unit,'count',p_count,'unit_rate_paise',rate,'total_paise',rate*p_count,'bookable',false,'quote_only',true);
END $$;
REVOKE ALL ON FUNCTION public.owner_set_extended_rates(uuid,uuid,integer,integer),public.extended_quote(uuid,timestamptz,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_set_extended_rates(uuid,uuid,integer,integer),public.extended_quote(uuid,timestamptz,text,integer) TO parkin_api;
COMMIT;
