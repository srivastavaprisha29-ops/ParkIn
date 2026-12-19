BEGIN;
CREATE OR REPLACE FUNCTION cancellation_quote(p_booking uuid,p_driver uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b bookings; fee integer;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND driver_id=p_driver;
 IF NOT FOUND OR b.status<>'reserved' OR b.starts_at<=statement_timestamp() OR (b.hold_expires_at IS NOT NULL AND b.hold_expires_at<=statement_timestamp()) THEN
 RAISE EXCEPTION 'Cancellation unavailable' USING ERRCODE='22023'; END IF;
 fee:=CASE WHEN b.hold_expires_at IS NOT NULL OR b.starts_at-statement_timestamp()>=interval '60 minutes' THEN 0 ELSE ((b.total_paise::bigint+2)/4)::integer END;
 RETURN jsonb_build_object('policyVersion','demo-v1','feePaise',fee,'refundQuotePaise',CASE WHEN b.hold_expires_at IS NOT NULL THEN 0 ELSE b.total_paise-fee END);
END $$;
COMMIT;
