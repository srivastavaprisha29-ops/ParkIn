BEGIN;
CREATE TABLE public.payment_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),booking_id uuid NOT NULL UNIQUE REFERENCES public.bookings(id),
 driver_id uuid NOT NULL,amount_paise integer NOT NULL CHECK(amount_paise>0),currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ordered','captured','failed','refund_pending','refunded')),
 provider_order_id text UNIQUE,provider_payment_id text UNIQUE,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(status='pending' OR status='failed' OR provider_order_id IS NOT NULL),
 CHECK(status NOT IN ('captured','refund_pending','refunded') OR provider_payment_id IS NOT NULL)
);
REVOKE ALL ON public.payment_intents FROM PUBLIC,parkin_api;
CREATE FUNCTION public.prepare_payment(p_booking uuid,p_driver uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings; p public.payment_intents;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND driver_id=p_driver FOR UPDATE;
 IF NOT FOUND OR b.status<>'reserved' OR b.hold_expires_at IS NOT NULL OR b.ends_at<=clock_timestamp() OR b.total_paise<=0 THEN RAISE EXCEPTION 'Payment unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO public.payment_intents(booking_id,driver_id,amount_paise) VALUES(b.id,p_driver,b.total_paise) ON CONFLICT(booking_id) DO NOTHING;
 SELECT * INTO STRICT p FROM public.payment_intents WHERE booking_id=b.id;
 IF p.amount_paise<>b.total_paise THEN RAISE EXCEPTION 'Booking amount changed' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('id',p.id,'booking_id',p.booking_id,'amount_paise',p.amount_paise,'currency',p.currency,'status',p.status,'provider_order_id',p.provider_order_id);
END $$;
REVOKE ALL ON FUNCTION public.prepare_payment(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.prepare_payment(uuid,uuid) TO parkin_api;
COMMIT;
