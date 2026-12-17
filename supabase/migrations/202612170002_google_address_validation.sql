-- Google Address Validation for US customer delivery addresses.
-- Address verification metadata is written only by the authenticated Edge Function.
alter table public.profiles
  add column if not exists city text not null default '',
  add column if not exists state text not null default '';

revoke update(address,city,state,zip,address_lat,address_lon,address_match,address_verified_at) on public.profiles from authenticated;
grant update(full_name,updated_at) on public.profiles to authenticated;

create or replace function public.require_verified_trm_address_for_order()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_profile public.profiles%rowtype;
begin
  select * into v_profile from public.profiles where id = new.customer_id;
  if not found or v_profile.address_verified_at is null
     or v_profile.address_lat is null or v_profile.address_lon is null
     or coalesce(v_profile.address,'') = '' or coalesce(v_profile.city,'') = ''
     or coalesce(v_profile.state,'') = '' or coalesce(v_profile.zip,'') = '' then
    raise exception 'Verify your complete US delivery address before placing an order.';
  end if;
  new.delivery_address := concat_ws(', ', v_profile.address, v_profile.city,
    v_profile.state, v_profile.zip);
  return new;
end;
$$;

drop trigger if exists trm_order_requires_verified_address on public.orders;
create trigger trm_order_requires_verified_address
before insert on public.orders
for each row execute function public.require_verified_trm_address_for_order();

revoke all on function public.require_verified_trm_address_for_order() from public, anon, authenticated;


-- Delivery zone: 30 straight-line miles from the Lewisville city-centre reference.
-- Centre: 33.0463, -96.9941.
alter table public.orders add column if not exists delivery_distance_miles numeric(7,2);

create or replace function public.require_verified_trm_address_for_order()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_distance_miles numeric;
  v_lat1 double precision;
  v_lon1 double precision;
  v_lat2 double precision := radians(33.0463::double precision);
  v_lon2 double precision := radians(-96.9941::double precision);
  v_a double precision;
begin
  select * into v_profile from public.profiles where id = new.customer_id;
  if not found or v_profile.address_verified_at is null
     or v_profile.address_lat is null or v_profile.address_lon is null
     or coalesce(v_profile.address,'') = '' or coalesce(v_profile.city,'') = ''
     or coalesce(v_profile.state,'') = '' or coalesce(v_profile.zip,'') = '' then
    raise exception 'Verify your complete US delivery address before placing an order.';
  end if;
  v_lat1 := radians(v_profile.address_lat::double precision);
  v_lon1 := radians(v_profile.address_lon::double precision);
  v_a := power(sin((v_lat1-v_lat2)/2),2) +
    cos(v_lat1)*cos(v_lat2)*power(sin((v_lon1-v_lon2)/2),2);
  v_distance_miles := 3958.7613 * 2 * asin(sqrt(least(1,greatest(0,v_a))));
  if v_distance_miles > 30.0 then
    raise exception 'This delivery address is %.1f miles from Lewisville and is outside our 30-mile delivery area.', v_distance_miles;
  end if;
  new.delivery_address := concat_ws(', ',v_profile.address,v_profile.city,v_profile.state,v_profile.zip);
  new.delivery_distance_miles := round(v_distance_miles,2);
  return new;
end;
$$;
