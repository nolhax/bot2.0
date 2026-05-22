# Discord Bot 2.0

Bot Discord avec système de niveaux et gestion de formulaires.

## 🚀 Déploiement sur Render

### Étape 1: Préparer GitHub

1. **Vérifie que ton repo est sur GitHub:**
   ```bash
   git remote -v
   ```
   
2. **Push les modifications:**
   ```bash
   git add .
   git commit -m "Config Render: ajout package.json et .gitignore"
   git push origin main
   ```

### Étape 2: Créer un service sur Render

1. Va sur https://render.com/
2. Crée un compte (avec GitHub)
3. Clique sur **"+ New +"** → **"Web Service"**
4. Sélectionne ton repo `bot2.0`
5. Configure ainsi:

| Setting | Value |
|---------|-------|
| **Name** | `discord-bot-2` |
| **Environment** | Node |
| **Build Command** | `npm install` |
| **Start Command** | `npm start` |
| **Instance Type** | Free |

### Étape 3: Ajouter les variables d'environnement

1. Scroll down → **"Environment"**
2. Clique **"Add Environment Variable"**
3. Ajoute toutes tes variables (depuis ton `.env` local):

```
DISCORD_TOKEN=ton_token_ici
DISCORD_CLIENT_ID=ton_client_id
DISCORD_GUILD_ID=123456789,987654321
ALLOWED_ROLE_IDS=123456789,987654321
ARCHIVE_CATEGORY_ID=123456789
TERMINATED_CATEGORY_ID=987654321
```

4. Clique **"Create Web Service"**

### Étape 4: C'est partí!

✅ Render va:
- Cloner ton repo
- Installer les dépendances (`npm install`)
- Démarrer ton bot (`npm start`)
- Le garder allumé 24/7

### 📊 Vérifier le statut

- Va à https://dashboard.render.com
- Clique sur ton service
- Onglet **"Logs"** pour voir en direct

## 🔄 Mises à jour

Pour déployer une nouvelle version:

```bash
git add .
git commit -m "Description des changements"
git push origin main
```

**Render redéploiera automatiquement!** ⚡

## 📝 Variables d'environnement requises

- `DISCORD_TOKEN` - Token du bot (Discord Developer Portal)
- `DISCORD_CLIENT_ID` - Client ID du bot
- `DISCORD_GUILD_ID` - ID(s) des serveurs (séparés par des virgules)
- `ALLOWED_ROLE_IDS` - ID(s) des rôles autorisés

## 🆓 Plan Gratuit Render

- ✅ Déploiement automatique
- ✅ 750 heures/mois (24/7 = ~730h)
- ✅ Redémarrage auto après inactivité
- ❌ Peut s'arrêter après 15min d'inactivité (à éviter pour un bot)

**Alternative:** Utilise Uptime Robot pour ping le bot régulièrement (voir section suivante)

## 🤖 Garder le bot actif avec Uptime Robot (optionnel)

1. Va sur https://uptimerobot.com/
2. Crée un compte gratuit
3. Ajoute un "HTTP(s) Monitoring"
4. URL: `https://ton-service-render.onrender.com`
5. Interval: 5 minutes

Cela ping ton bot toutes les 5 minutes pour éviter qu'il s'arrête.

---

**Questions?** Dis-moi si tu as un souci! 🚀
