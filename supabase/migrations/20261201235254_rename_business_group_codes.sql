CREATE OR REPLACE FUNCTION public.business_type_group(p_type text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  with normalized as (
    select lower(trim(regexp_replace(
      translate(coalesce(p_type, ''),
        'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ',
        'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn'
      ),
      '\s+', ' ', 'g'
    ))) as key
  )
  select case
    when key = '' then 'services'
    when key in ('psicologia', 'psicologo', 'psiquiatria', 'psiquiatra') then 'consultations'
    when key in (
      'p. trainer', 'personal trainer', 'personal', 'academia', 'pilates', 'yoga',
      'danca', 'musica', 'idiomas', 'idioma', 'escola de idiomas', 'natacao',
      'crossfit', 'ginastica'
    ) then 'classes'
    else 'services'
  end
  from normalized;
$function$;
