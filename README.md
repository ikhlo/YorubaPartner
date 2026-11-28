# Yorùbá Partner

Atelier oral local avec trois situations. Node.js 24, un navigateur avec micro et une connexion Internet sont nécessaires.

Démarrer avec `node server.mjs`, puis ouvrir http://localhost:4173. Le serveur lit les variables d’environnement ou un fichier privé `.env.local` à la racine.

- `OPENAI_API_KEY` alimente les relances et le bilan.
- `ELEVENLABS_API_KEY` doit autoriser la synthèse et la transcription. Sans clé API, le serveur utilise le CLI ElevenLabs authentifié pour la synthèse et la transcription. `ELEVENLABS_CLI` peut indiquer le chemin de son exécutable. Les fichiers audio temporaires de chaque appel sont supprimés à sa fin.
- `ELEVENLABS_VOICE_ID` permet de changer la voix.

Le navigateur démarre l’écoute à la fin de chaque réplique. Une réponse déclenche la transcription après environ 1,65 seconde de silence. Le bouton « Prendre la parole » permet aussi de démarrer manuellement. Une séance peut être terminée à tout moment et se clôt après douze échanges.

ElevenLabs reçoit les enregistrements de réponse et les textes à vocaliser. OpenAI reçoit le texte des échanges pour la conversation et le bilan. Le bilan permet de réécouter sa propre réponse, d’entendre ElevenLabs prononcer la transcription et de reprendre une question passée. Les extraits enregistrés et l’historique restent en mémoire dans le navigateur jusqu’à la sortie du bilan. Les corrections portent sur le texte transcrit. L’analyse acoustique des tons reste à développer.
