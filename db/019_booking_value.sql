BEGIN;
CREATE FUNCTION owner_booking_value(p_owner uuid,p_facility uuid,p_from timestamptz,p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
WITH cohort AS (
 SELECT b.id,b.total_paise,b.starts_at,s.facility_id,
 CASE WHEN a.decision='no_show' THEN 'no_show'
 WHEN b.status='cancelled' THEN 'cancelled'
 WHEN b.hold_expires_at IS NOT NULL THEN 'hold'
 WHEN c.checked_out_at IS NOT NULL THEN 'checked_out'
 ELSE 'confirmed' END AS category
 FROM public.bookings b JOIN public.parking_spots s ON s.id=b.spot_id
 LEFT JOIN public.attendance_events a ON a.booking_id=b.id
 LEFT JOIN public.checkout_events c ON c.booking_id=b.id
 WHERE s.owner_id=p_owner AND (p_facility IS NULL OR s.facility_id=p_facility)
 AND b.starts_at>=p_from AND b.starts_at<p_to
), daily AS (
 SELECT (starts_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
 count(*) FILTER(WHERE category IN ('confirmed','checked_out')) AS booking_count,
 coalesce(sum(total_paise) FILTER(WHERE category IN ('confirmed','checked_out')),0) AS booking_value_paise
 FROM cohort GROUP BY 1
), facilities AS (
 SELECT facility_id,count(*) FILTER(WHERE category IN ('confirmed','checked_out')) AS booking_count,
 coalesce(sum(total_paise) FILTER(WHERE category IN ('confirmed','checked_out')),0) AS booking_value_paise FROM cohort GROUP BY facility_id
)
SELECT jsonb_build_object('currency','INR','basis','scheduled_start_booking_value_not_payments',
 'summary',(SELECT jsonb_build_object(
 'booking_count',count(*) FILTER(WHERE category IN ('confirmed','checked_out')),
 'booking_value_paise',coalesce(sum(total_paise) FILTER(WHERE category IN ('confirmed','checked_out')),0),
 'checked_out_value_paise',coalesce(sum(total_paise) FILTER(WHERE category='checked_out'),0),
 'cancelled_value_paise',coalesce(sum(total_paise) FILTER(WHERE category='cancelled'),0),
 'no_show_value_paise',coalesce(sum(total_paise) FILTER(WHERE category='no_show'),0),
 'average_booking_value_paise',round(avg(total_paise) FILTER(WHERE category IN ('confirmed','checked_out'))),
 'settled_revenue_paise',NULL) FROM cohort),
 'daily',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY day),'[]'::jsonb) FROM daily d),
 'facilities',(SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY facility_id),'[]'::jsonb) FROM facilities f))
$$;
REVOKE ALL ON FUNCTION owner_booking_value(uuid,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_booking_value(uuid,uuid,timestamptz,timestamptz) TO parkin_api;
COMMIT;
