# Lu automatiquement par gunicorn au démarrage (Render).
# Les appels à Gemini (assistant, lecture des pièces) peuvent dépasser 30 s : on laisse 60 s.
timeout = 60
# Des fils d'exécution pour qu'un appel lent à l'IA ne bloque pas les autres utilisateurs.
worker_class = 'gthread'
threads = 4
