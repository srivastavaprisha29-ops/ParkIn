BEGIN;
CREATE TABLE public.extended_visits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES public.bookings(id),
 entered_at timestamptz NOT NULL,
 exited_at timestamptz,
 entry_operator uuid NOT NULL,
 exit_operator uuid,
 CHECK ((exited_at IS NULL)=(exit_operator IS NULL)),
 CHECK (exited_at IS NULL OR exited_at>=entered_at)
);
CREATE UNIQUE INDEX extended_visits_one_open ON public.extended_visits(booking_id) WHERE exited_at IS NULL;
CREATE INDEX extended_visits_history ON public.extended_visits(booking_id,entered_at DESC);
REVOKE ALL ON public.extended_visits FROM PUBLIC,parkin_api;
INSERT INTO public.extended_visits(booking_id,entered_at,exited_at,entry_operator,exit_operator)
SELECT b.id,a.recorded_at,c.checked_out_at,a.operator_id,c.operator_id
FROM public.bookings b JOIN public.attendance_events a ON a.booking_id=b.id AND a.decision='checked_in'
LEFT JOIN public.checkout_events c ON c.booking_id=b.id
WHERE b.duration_unit IN ('day','month');
COMMIT;
