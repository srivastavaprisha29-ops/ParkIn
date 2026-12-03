BEGIN;
CREATE FUNCTION owner_reservations(p_owner uuid,p_facility uuid,p_spot uuid,p_from timestamptz,p_to timestamptz,p_status text,p_limit integer,p_offset integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.starts_at DESC,v.booking_id DESC),'[]'::jsonb)
 FROM (
 SELECT * FROM (
 SELECT b.id AS booking_id,s.id AS spot_id,s.name AS spot_name,s.facility_id,b.starts_at,b.ends_at,b.total_paise,
 a.decision AS attendance,c.checked_out_at,
 CASE WHEN a.decision='no_show' THEN 'no_show'
 WHEN b.status='cancelled' THEN 'cancelled'
 WHEN b.hold_expires_at IS NOT NULL AND b.hold_expires_at<=now() THEN 'expired'
 WHEN b.hold_expires_at IS NOT NULL THEN 'held'
 WHEN c.checked_out_at IS NOT NULL OR b.ends_at<=now() THEN 'completed'
 WHEN b.starts_at<=now() THEN 'active' ELSE 'upcoming' END AS lifecycle
 FROM public.bookings b JOIN public.parking_spots s ON s.id=b.spot_id
 LEFT JOIN public.attendance_events a ON a.booking_id=b.id
 LEFT JOIN public.checkout_events c ON c.booking_id=b.id
 WHERE s.owner_id=p_owner AND (p_facility IS NULL OR s.facility_id=p_facility)
 AND (p_spot IS NULL OR s.id=p_spot) AND b.starts_at<p_to AND b.ends_at>p_from
 ) q WHERE p_status IS NULL OR q.lifecycle=p_status
 ORDER BY starts_at DESC,booking_id DESC LIMIT greatest(1,least(p_limit,100)) OFFSET greatest(0,p_offset)
 ) v
$$;
REVOKE ALL ON FUNCTION owner_reservations(uuid,uuid,uuid,timestamptz,timestamptz,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_reservations(uuid,uuid,uuid,timestamptz,timestamptz,text,integer,integer) TO parkin_api;
COMMIT;
