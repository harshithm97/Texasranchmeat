-- Guest checkout: no Supabase Auth account is required to place an order.
-- Guest orders remain Awaiting Payment until an authorized payment confirmation.
alter table public.orders alter column customer_id drop not null;
alter table public.orders
  add column if not exists guest_name text,
  add column if not exists guest_email text,
  add column if not exists guest_phone text,
  add column if not exists guest_address text,
  add column if not exists guest_city text,
  add column if not exists guest_state text,
  add column if not exists guest_zip text,
  add column if not exists guest_address_lat double precision,
  add column if not exists guest_address_lon double precision;

alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('Awaiting Payment','Received','Packaged','On the Way!','Delivered','Cancelled'));

create or replace function public.require_verified_trm_address_for_order()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_lat double precision;
  v_lon double precision;
  v_distance double precision;
  v_a double precision;
begin
  if new.customer_id is not null then
    select * into v_profile from public.profiles where id = new.customer_id;
    if not found or v_profile.address_verified_at is null
      or v_profile.address_lat is null or v_profile.address_lon is null
      or coalesce(v_profile.address,'')='' or coalesce(v_profile.city,'')=''
      or coalesce(v_profile.state,'')='' or coalesce(v_profile.zip,'')='' then
      raise exception 'Verify your complete delivery address before placing an account order.';
    end if;
    v_lat := v_profile.address_lat::double precision;
    v_lon := v_profile.address_lon::double precision;
    new.delivery_address := concat_ws(', ',v_profile.address,v_profile.city,v_profile.state,v_profile.zip);
  else
    if coalesce(new.guest_name,'')='' or coalesce(new.guest_email,'')=''
      or coalesce(new.guest_phone,'')='' or coalesce(new.guest_address,'')=''
      or coalesce(new.guest_city,'')='' or coalesce(new.guest_state,'')=''
      or coalesce(new.guest_zip,'')='' or new.guest_address_lat is null
      or new.guest_address_lon is null then
      raise exception 'Complete all guest contact and delivery details.';
    end if;
    v_lat := new.guest_address_lat;
    v_lon := new.guest_address_lon;
    new.delivery_address := concat_ws(', ',new.guest_address,new.guest_city,new.guest_state,new.guest_zip);
  end if;
  if v_lat not between -90 and 90 or v_lon not between -180 and 180 then
    raise exception 'The delivery address coordinates are invalid.';
  end if;
  v_a := power(sin((radians(v_lat)-radians(32.917::double precision))/2),2)
    + cos(radians(v_lat))*cos(radians(32.917::double precision))
    * power(sin((radians(v_lon)-radians(-96.972::double precision))/2),2);
  v_distance := 3958.7613 * 2 * asin(sqrt(least(1,greatest(0,v_a))));
  if v_distance > 35 then
    raise exception 'This address is %.1f miles from the 75063 Irving delivery hub and is outside our 35-mile delivery area.',v_distance;
  end if;
  new.delivery_distance_miles := round(v_distance::numeric,2);
  return new;
end; $$;

drop trigger if exists trm_order_requires_verified_address on public.orders;
create trigger trm_order_requires_verified_address
before insert on public.orders for each row
execute function public.require_verified_trm_address_for_order();
revoke all on function public.require_verified_trm_address_for_order() from public, anon, authenticated;

create or replace function public.place_guest_order(
  p_items jsonb, p_payment_method text,
  p_name text, p_email text, p_phone text,
  p_address text, p_city text, p_state text, p_zip text,
  p_lat double precision, p_lon double precision
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_product public.products%rowtype;
  v_qty integer;
  v_product_id text;
  v_subtotal numeric(10,2) := 0;
  v_fee numeric(10,2) := 2.99;
  v_order_id uuid;
begin
  if p_payment_method not in ('Zelle','Venmo','Stripe') then raise exception 'Choose a supported payment method.'; end if;
  if length(trim(coalesce(p_name,''))) < 2 or p_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$'
    or length(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g')) not between 10 and 15 then
    raise exception 'Enter a valid name, email address, and phone number.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items)=0 then raise exception 'Your basket is empty.'; end if;
  for v_product_id,v_qty in
    select item->>'product_id',sum((item->>'quantity')::integer)::integer
    from jsonb_array_elements(p_items) as x(item) group by item->>'product_id'
  loop
    if v_product_id is null or v_qty<1 or v_qty>30 then raise exception 'Invalid item quantity.'; end if;
    select * into v_product from public.products where id=v_product_id and active=true for update;
    if not found then raise exception 'A selected product is unavailable.'; end if;
    if v_product.stock<v_qty then raise exception 'Insufficient stock for %.',v_product.name; end if;
    v_subtotal := v_subtotal + v_product.weight_lb*v_product.price_per_lb*v_qty;
  end loop;
  insert into public.orders(customer_id,status,payment_method,payment_status,subtotal,delivery_fee,total,delivery_address,
    guest_name,guest_email,guest_phone,guest_address,guest_city,guest_state,guest_zip,guest_address_lat,guest_address_lon)
  values(null,'Awaiting Payment',p_payment_method,'Pending',v_subtotal,v_fee,v_subtotal+v_fee,
    concat_ws(', ',p_address,p_city,p_state,p_zip),trim(p_name),lower(trim(p_email)),trim(p_phone),
    trim(p_address),trim(p_city),upper(trim(p_state)),trim(p_zip),p_lat,p_lon)
  returning id into v_order_id;
  for v_product_id,v_qty in
    select item->>'product_id',sum((item->>'quantity')::integer)::integer
    from jsonb_array_elements(p_items) as x(item) group by item->>'product_id'
  loop
    select * into v_product from public.products where id=v_product_id for update;
    update public.products set stock=stock-v_qty,updated_at=now() where id=v_product.id;
    insert into public.order_items(order_id,product_id,product_name,quantity,weight_lb,price_per_lb,line_total)
    values(v_order_id,v_product.id,v_product.name,v_qty,v_product.weight_lb,v_product.price_per_lb,
      v_product.weight_lb*v_product.price_per_lb*v_qty);
  end loop;
  return v_order_id;
end; $$;

revoke all on function public.place_guest_order(jsonb,text,text,text,text,text,text,text,text,double precision,double precision) from public, anon, authenticated;
grant execute on function public.place_guest_order(jsonb,text,text,text,text,text,text,text,text,double precision,double precision) to service_role;

-- Do not allow unpaid orders to enter fulfillment stages.
create or replace function public.guard_trm_order_payment_acceptance()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status not in ('Awaiting Payment','Cancelled') and new.payment_status <> 'Paid' then
    raise exception 'Payment must be confirmed before an order can be accepted for fulfillment.';
  end if;
  return new;
end; $$;
drop trigger if exists trm_order_payment_acceptance on public.orders;
create trigger trm_order_payment_acceptance
before update of status,payment_status on public.orders
for each row execute function public.guard_trm_order_payment_acceptance();
revoke all on function public.guard_trm_order_payment_acceptance() from public, anon, authenticated;

-- Release reserved stock if an unpaid guest order is cancelled or its Stripe session expires.
create or replace function public.restore_trm_guest_order_stock_on_cancel()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status='Awaiting Payment' and old.payment_status='Pending'
     and new.status='Cancelled' then
    update public.products p set stock=p.stock+items.quantity,updated_at=now()
    from (
      select product_id,sum(quantity)::integer as quantity
      from public.order_items where order_id=new.id group by product_id
    ) items
    where p.id=items.product_id;
  end if;
  return new;
end; $$;
drop trigger if exists trm_restore_guest_stock_on_cancel on public.orders;
create trigger trm_restore_guest_stock_on_cancel
after update of status on public.orders
for each row execute function public.restore_trm_guest_order_stock_on_cancel();
revoke all on function public.restore_trm_guest_order_stock_on_cancel() from public, anon, authenticated;
