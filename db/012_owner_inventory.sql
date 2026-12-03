BEGIN;
CREATE FUNCTION owner_inventory(p_owner uuid) RETURNS SETOF parking_spots
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT * FROM public.parking_spots WHERE owner_id=p_owner ORDER BY name,id LIMIT 100
$$;
CREATE FUNCTION owner_create_spot(p_owner uuid,p_name text,p_area text,p_vehicle text,p_rate integer) RETURNS parking_spots
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE s public.parking_spots;
BEGIN
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,active)
 VALUES(p_owner,p_name,p_area,p_vehicle,p_rate,false) RETURNING * INTO s;
 RETURN s;
END $$;
CREATE FUNCTION owner_update_spot(p_owner uuid,p_spot uuid,p_rate integer,p_active boolean) RETURNS parking_spots
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE s public.parking_spots;
BEGIN
 UPDATE public.parking_spots SET hourly_rate_paise=p_rate,active=p_active WHERE id=p_spot AND owner_id=p_owner RETURNING * INTO s;
 IF NOT FOUND THEN RAISE EXCEPTION 'Inventory unavailable' USING ERRCODE='22023'; END IF;
 RETURN s;
END $$;
REVOKE ALL ON FUNCTION owner_inventory(uuid),owner_create_spot(uuid,text,text,text,integer),owner_update_spot(uuid,uuid,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_inventory(uuid),owner_create_spot(uuid,text,text,text,integer),owner_update_spot(uuid,uuid,integer,boolean) TO parkin_api;
COMMIT;
