-- His name carries his title, and both are English on every surface in every
-- language: «Programmer Mohamed Fathy», with the founder line reading
-- «Founder & Programmer Mohamed Fathy».
-- The Founder's own account row was created before that rule, so it is brought
-- in line here instead of being the one place in the panel that still shows the
-- bare old name.
UPDATE users
   SET full_name  = 'Programmer Mohamed Fathy',
       title      = 'Founder & Programmer',
       updated_at = CURRENT_TIMESTAMP
 WHERE is_platform = 1
   AND platform_role = 'super_admin'
   AND full_name IN ('Mohamed Fathey', 'محمد فتحي', 'باشمهندس محمد فتحي',
                     'Eng. Mohamed Fathey', 'مبرمج محمد فتحي');
