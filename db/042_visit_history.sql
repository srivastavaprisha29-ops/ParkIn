BEGIN;
CREATE OR REPLACE FUNCTION public.api_visit_history(p_driver uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.checked_in_at DESC),'[]'::jsonb)
 FROM (
 SELECT b.id AS booking_id,NULL::uuid AS visit_id,a.recorded_at AS checked_in_at,c.checked_out_at,c.duration_seconds
 FROM public.bookings b JOIN public.attendance_events a ON a.booking_id=b.id AND a.decision='checked_in'
 LEFT JOIN public.checkout_events c ON c.booking_id=b.id WHERE b.driver_id=p_driver AND b.duration_unit='hour'
 UNION ALL
 SELECT b.id,e.id,e.entered_at,e.exited_at,CASE WHEN e.exited_at IS NOT NULL THEN floor(extract(epoch FROM e.exited_at-e.entered_at))::bigint END
 FROM public.extended_visits e JOIN public.bookings b ON b.id=e.booking_id WHERE b.driver_id=p_driver
 ORDER BY checked_in_at DESC LIMIT 100
 ) v
$$;
CREATE FUNCTION public.operator_open_visits(p_operator uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.entered_at DESC),'[]'::jsonb) FROM
 (SELECT e.id AS visit_id,e.booking_id,e.entered_at,s.name AS spot_name FROM public.extended_visits e JOIN public.bookings b ON b.id=e.booking_id JOIN public.parking_spots s ON s.id=b.spot_id WHERE s.owner_id=p_operator AND e.exited_at IS NULL ORDER BY e.entered_at DESC LIMIT 100) v
$$;
REVOKE ALL ON FUNCTION public.operator_open_visits(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.operator_open_visits(uuid) TO parkin_api;
COMMIT;
