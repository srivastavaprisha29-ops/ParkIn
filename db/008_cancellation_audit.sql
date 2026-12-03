BEGIN;
CREATE TABLE cancellation_audit (
 booking_id uuid PRIMARY KEY REFERENCES bookings(id), driver_id uuid NOT NULL,
 cancelled_at timestamptz NOT NULL, policy_version text NOT NULL,
 fee_paise integer NOT NULL CHECK(fee_paise>=0),
 refund_quote_paise integer NOT NULL CHECK(refund_quote_paise>=0)
);
REVOKE ALL ON cancellation_audit FROM PUBLIC,parkin_api;
CREATE FUNCTION cancellation_quote(p_booking uuid,p_driver uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b bookings; fee integer;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND driver_id=p_driver;
 IF NOT FOUND OR b.status<>'reserved' OR b.starts_at<=statement_timestamp() THEN
 RAISE EXCEPTION 'Cancellation unavailable' USING ERRCODE='22023'; END IF;
 fee:=CASE WHEN b.hold_expires_at IS NOT NULL OR b.starts_at-statement_timestamp()>=interval '60 minutes' THEN 0 ELSE (b.total_paise+2)/4 END;
 RETURN jsonb_build_object('policyVersion','demo-v1','feePaise',fee,'refundQuotePaise',CASE WHEN b.hold_expires_at IS NOT NULL THEN 0 ELSE b.total_paise-fee END);
END $$;
CREATE OR REPLACE FUNCTION cancel_booking(p_booking uuid,p_driver uuid) RETURNS bookings
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b bookings; q jsonb;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND driver_id=p_driver FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Booking cannot be cancelled' USING ERRCODE='22023'; END IF;
 IF b.status='cancelled' AND EXISTS(SELECT 1 FROM public.cancellation_audit WHERE booking_id=b.id) THEN RETURN b; END IF;
 q:=public.cancellation_quote(p_booking,p_driver);
 UPDATE public.bookings SET status='cancelled',cancelled_at=statement_timestamp() WHERE id=p_booking RETURNING * INTO b;
 INSERT INTO public.cancellation_audit VALUES(b.id,p_driver,b.cancelled_at,q->>'policyVersion',(q->>'feePaise')::integer,(q->>'refundQuotePaise')::integer);
 RETURN b;
END $$;
REVOKE ALL ON FUNCTION cancellation_quote(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cancellation_quote(uuid,uuid) TO parkin_api;
COMMIT;
