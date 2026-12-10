(function (bundledVersion) {
    'use strict';

    if (!window.Lampa || window.open4kPages || window.open4kPluginLoaded) return;

    var installation = document.currentScript;
    var baseUrl = installationBase(installation && installation.src) || 'https://open4k-tv.github.io/';
    var version = bundledVersion;
    var pendingRuntime = null;
    var checking = false;
    var started = false;
    var afterRefresh = null;

    var host = window.open4kPages = {
        runtime: null,
        openCard: function (movie) {
            var activity = window.Lampa.Activity;
            var previous = activity && activity.active();
            afterRefresh = function () {
                if (!activity || activity.active() === previous) host.runtime.openCard(movie);
            };
            if (!pendingRuntime) refresh();
        },
        publish: function (script, runtime) {
            if (!host.runtime && script === installation) {
                host.runtime = runtime;
                return true;
            }
            if (!pendingRuntime || script !== pendingRuntime.script) return false;

            host.runtime = runtime;
            version = pendingRuntime.version;
            return true;
        },
        start: function () {
            if (started) return;
            started = true;

            refresh();
            window.setInterval(refresh, 2 * 60 * 1000);
            document.addEventListener('visibilitychange', function () {
                if (!document.hidden) refresh();
            });
        }
    };

    function installationBase(src) {
        if (typeof src !== 'string') return '';
        var match = /^(https:\/\/[^/?#]+\/(?:[^?#]*\/)?)(?:open-4k|p)\.js(?:[?#]|$)/i.exec(src);
        return match ? match[1] : '';
    }

    function openWhenReady() {
        if (checking || pendingRuntime || !afterRefresh) return;
        var callback = afterRefresh;
        afterRefresh = null;
        callback();
    }

    function loadRuntime(nextVersion) {
        if (nextVersion === version || pendingRuntime || typeof nextVersion !== 'string' ||
            !/^[a-f0-9]{64}$/.test(nextVersion)) return;

        var script = document.createElement('script');
        pendingRuntime = { script: script, version: nextVersion };

        function cleanup() {
            if (!pendingRuntime || pendingRuntime.script !== script) return;
            window.clearTimeout(timeout);
            if (script.parentNode) script.parentNode.removeChild(script);
            pendingRuntime = null;
            openWhenReady();
        }

        var timeout = window.setTimeout(cleanup, 8000);
        script.onload = script.onerror = cleanup;
        script.src = baseUrl + 'runtime-' + nextVersion + '.js';
        document.head.appendChild(script);
    }

    function refresh() {
        if (checking) return;
        checking = true;

        function finish() { checking = false; openWhenReady(); }

        try {
            var request = new XMLHttpRequest();
            request.open('GET', baseUrl + 'release.json?check=' + Date.now(), true);
            request.timeout = 5000;
            request.onload = function () {
                var release;
                try { if (request.status === 200) release = JSON.parse(request.responseText); } catch (error) {}
                if (release && typeof release === 'object') loadRuntime(release.version);
                finish();
            };
            request.onerror = request.ontimeout = request.onabort = finish;
            request.send();
        } catch (error) {
            finish();
        }
    }
}('53af374edccd6fa90c78a3d23955cd7329331132944eee88d463abe23bca9abc'));

(function () {
    'use strict';

    var lampa = window.Lampa;
    var pagesHost = window.open4kPages;
    if (!lampa || (window.open4kPluginLoaded && !pagesHost)) return;

    var collapsMirrors = ['https://api.nextembed.ws/embed/', 'https://api.kinogram.best/embed/'];
    var z01Host = 'https://z01.online', z01Reserve = 'https://s1.z01.online';
    var lordFilmReserves = ['https://s2.z01.online','https://s3.z01.online'], lordFilmReserveTime = 4000;
    var cardRequest = 0;

    var menuTitle = 'Открытое 4K';
    var icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 9l5 3-5 3z"/></svg>';
    var names = {collaps:'Collaps',lordfilm:'LordFilm',hdvb:'HDVB',hdhub:'4KHDHub',cdnvideohub:'VideoHUB',veoveo:'VeoVeo',
        kinobd:'KinoBD',mirage:'Mirage',zetflix:'Zetflix',
        eneyida:'Eneyida',uaflix:'UAFlix',klonua:'KlonUA',aniliberty:'AniLiberty',archive:'Internet Archive (тест)',z01:'Z01'};
    var trialSources = ['kinobd','mirage','zetflix'];

    function trialZ01Source(key) {
        return key === 'mirage' || key === 'zetflix';
    }

    var vixCatalog, vixLoadedAt = 0, vixWaiting = [];

    function vixIndex(done) {
        if (vixCatalog && Date.now() - vixLoadedAt < 3600000) { done(vixCatalog); return; }
        vixWaiting.push(done);
        if (vixWaiting.length > 1) return;
        readResponse('https://open4k-tv.github.io/vix-catalog.json', 10000, function (response) {
            return JSON.parse(response.responseText);
        }, function (data) {
            if (data && Array.isArray(data.movie) && Array.isArray(data.tv)) {
                vixCatalog = data;
                vixLoadedAt = Date.now();
            }
            var waiting = vixWaiting;
            vixWaiting = [];
            waiting.forEach(function (callback) { callback(vixCatalog); });
        });
    }

    function indexedIds(movie, done) {
        var tmdb = Number(movie.tmdb_id || ((!movie.source || movie.source === 'tmdb') && movie.id));
        if (!tmdb) { done([]); return; }
        vixIndex(function (catalog) {
            var entries = catalog && catalog[isSeries(movie) ? 'tv' : 'movie'];
            for (var i = 0; entries && i < entries.length; i++) {
                if (entries[i][0] !== tmdb || !entries[i][1]) continue;
                var digits = String(entries[i][1]);
                while (digits.length < 7) digits = '0' + digits;
                done(collapsIds({imdb_id:'tt' + digits})); return;
            }
            done([]);
        });
    }

    function closeRequests(scope) {
        if (!scope) return;
        scope.closed = true;
        if (scope.timer) window.clearTimeout(scope.timer);
        if (scope.probe) closeRequests(scope.probe);
        scope.requests.forEach(function (request) { request.abort(); });
        scope.requests.clear();
    }

    function readResponse(url, timeout, read, done, body, scope, limitBytes) {
        if (scope && scope.closed) return;
        var request = new XMLHttpRequest(), finished = false;
        function finish(value,reason,detail) {
            if (finished) return;
            finished = true;
            if (scope) {
                scope.requests.delete(request);
                if (scope.closed) return;
            }
            done(value,reason,request.status,detail);
        }
        try {
            request.open(body ? 'POST' : 'GET', url, true);
            request.timeout = timeout;
            request.onload = function () {
                if (request.status < 200 || request.status >= 300) {
                    finish('',request.status === 404 || request.status === 410 ? undefined : 'temporary');
                    return;
                }
                if (limitBytes && request.responseText.length > limitBytes) { finish('',undefined,'size'); return; }
                var result;
                try { result = read(request); }
                catch (error) { finish('','temporary','format'); return; }
                finish(result);
            };
            request.onerror = function () { finish('','temporary','network'); };
            request.ontimeout = function () { finish('','temporary','timeout'); };
            request.onabort = function () { finish('', 'abort'); };
            if (limitBytes) request.onprogress = function (event) {
                if (event.loaded <= limitBytes && (!event.lengthComputable || event.total <= limitBytes)) return;
                request.onabort = null;
                request.abort();
                finish('',undefined,'size');
            };
            if (scope) scope.requests.add(request);
            request.send(body || null);
        } catch (error) {
            finish('','temporary','network');
        }
    }

    function startContentNavigation(focus,rightFromList,stepRow) {
        var nav = window.Navigator;
        function move(direction,edge) {
            if (edge && !nav.canmove(direction)) lampa.Controller.toggle(edge);
            else nav.move(direction);
        }
        lampa.Controller.add('content',{
            toggle:focus,
            up:function () { if (!stepRow || !stepRow(-1)) move('up','head'); },
            left:function () { move('left','menu'); },
            down:function () { if (!stepRow || !stepRow(1)) move('down'); },
            right:function () { if (!rightFromList || !rightFromList()) move('right'); },
            back:function () { lampa.Activity.backward(); }
        });
        lampa.Controller.toggle('content');
    }

    function showPicker(title, items, controller, onBack) {
        if (controller === 'content' && lampa.Component && lampa.Activity && window.Navigator) {
            if (!window.Lampa.Component.get('open4k_sources')) {
                lampa.Component.add('open4k_sources', function (options) {
                    var root = window.$('<div class="scroll open4k-sources"></div>').css({
                        display: 'block', height: '100%', overflowY: 'auto', padding: '1.5em', boxSizing: 'border-box'
                    });
                    var last;
                    this.create = function () {
                        (options.rows || []).forEach(function (row) {
                            var button = window.$('<div class="selector settings-param"></div>').css({
                                width: '100%', maxWidth: '42em', marginBottom: '0.45em', boxSizing: 'border-box'
                            }).appendTo(root);
                            window.$('<div class="settings-param__name"></div>').text(row.title).appendTo(button);
                            if (row.subtitle) window.$('<div class="settings-param__descr"></div>').text(row.subtitle).appendTo(button);
                            button.on('hover:focus', function () { last = this; this.scrollIntoView({block: 'nearest'}); });
                            button.on('hover:enter', function () { if (row.action) row.action(); });
                        });
                        this.activity.loader(false);
                        this.activity.toggle();
                        return root;
                    };
                    this.start = function () {
                        startContentNavigation(function () {
                            lampa.Controller.collectionSet(root);
                            lampa.Controller.collectionFocus(last || false, root);
                        });
                    };
                    this.render = function () { return root; };
                    this.pause = this.stop = function () {};
                    this.destroy = function () { root.remove(); };
                });
            }
            lampa.Activity.push({ component: 'open4k_sources', title: title, rows: items });
            return;
        }
        var selected = false;
        lampa.Select.show({
            title: title,
            items: items,
            nohide: true,
            nomark: true,
            onSelect: function (item) {
                selected = true;
                lampa.Select.close();
                lampa.Controller.toggle(controller);
                item.action();
            },
            onBack: function () {
                if (selected) return;
                if (onBack) onBack();
                else lampa.Controller.toggle(controller);
            }
        });
    }

    function play(title, url) {
        lampa.Player.play({ title: title, url: url, launch_player: 'lampa' });
    }

    function parseStreamUrl(value) {
        var raw = (typeof value === 'string' ? value : '').trim();
        if (!/^https?:\/\//i.test(raw) || /[\s\\<>"']/.test(raw)) return '';

        // An anchor also works on older TV browsers that lack the URL constructor.
        var url = document.createElement('a');
        url.href = raw;
        if (!url.hostname || raw.split('/')[2].indexOf('@') !== -1) return '';
        if (!/\.(mp4|webm|mkv|m3u8|mpd)$/i.test(url.pathname)) return '';
        return url.href;
    }

    function openStream(controller) {
        var cancelled = false;
        var keyboard = lampa.Input.edit({
            title: 'Прямая ссылка на видео',
            value: '',
            free: true,
            nosave: true,
            nomic: true
        }, function (value) {
            // Lampa returns the typed value on Enter and Back. Wait for the keyboard event.
            setTimeout(function () {
                lampa.Controller.toggle(controller);
                if (cancelled || !value) return;

                var url = parseStreamUrl(value);
                if (url) play('Свой поток', url);
                else lampa.Noty.show('Введите HTTP(S)-ссылку на MP4, WebM, MKV, M3U8 или MPD.');
            }, 0);
        });
        if (keyboard && keyboard.listener) {
            keyboard.listener.follow('back', function () { cancelled = true; });
        }
    }

    function showCatalog(controller) {
        var items = [{title:'Найти фильм в Lampa',action:function () {
            if (lampa.Search) lampa.Search.open({input:''});
            else lampa.Noty.show('Откройте карточку фильма в Lampa');
        }}];
        if (lampa.Input && lampa.Input.edit) items.push({title:'Открыть свой поток',action:function () { openStream(controller); }});
        showPicker(menuTitle,items,controller);
    }

    function cardTitle(movie) {
        if (movie.media_type === 'person') return '';
        var titles = [movie.title, movie.name, movie.original_title, movie.original_name];
        for (var i = 0; i < titles.length; i++) {
            if (typeof titles[i] === 'string' && titles[i].trim()) return titles[i].trim();
        }
        return '';
    }

    function isSeries(movie) {
        if (movie.media_type === 'movie') return false;
        return movie.media_type === 'tv' || !!(movie.first_air_date || movie.number_of_seasons || (movie.seasons || []).length);
    }

    function resolveMovieIds(movie, resolve) {
        var ids = collapsIds(movie);
        if (ids.length) { resolve(ids); return; }
        var tmdb = lampa.Api && lampa.Api.sources && lampa.Api.sources.tmdb;
        function fallback() { indexedIds(movie,resolve); }
        if ((!movie.source || movie.source === 'tmdb') && movie.id && tmdb && tmdb.external_ids) {
            tmdb.external_ids({id:movie.id,type:isSeries(movie)?'tv':'movie'},function (external) {
                if (external && external.imdb_id) resolve(collapsIds(external)); else fallback();
            },fallback);
        } else fallback();
    }

    function collapsIds(movie) {
        var imdb = movie.imdb_id || (movie.external_ids && movie.external_ids.imdb_id);
        var kp = movie.kinopoisk_id || movie.kp_id;
        var ids = [];
        if (/^tt[0-9]{7,12}$/.test(imdb)) ids.push('imdb/' + imdb);
        if (/^[1-9][0-9]{0,9}$/.test(kp)) ids.push('kp/' + kp);
        return ids;
    }

    function collapsHls(value) {
        if (typeof value === 'string' &&
            /^https:\/\/(?:[a-z0-9-]+\.)*interkh\.com\/[a-z0-9_./%-]+\.m3u8(?:\?[^\s<>"'#\\]*)?$/i.test(value)) {
            return value;
        }
        return '';
    }

    function qualityTier(w,h) {
        return w >= 3840 ? 2160 : w >= 2560 ? 1440 : w === 1920 ? 1080 : w === 1280 ? 720 : Number(h) || 0;
    }
    function qualityLabel(tier) { return tier === 2160 ? '4K' : tier ? tier+'p' : ''; }
    function withQuality(name,tier) { return tier ? name+' · '+qualityLabel(tier) : name; }
    function checkAll(items,check,done) {
        var remaining = items.length, next = 0;
        if (!remaining) { done(); return; }
        function worker() {
            if (next >= items.length) return;
            check(items[next++],function () { if (!--remaining) done(); else worker(); });
        }
        for (var i=0;i<Math.min(2,items.length);i++) worker();
    }
    function historyKeyFor(movie) {
        return 'open4k_watched_'+(isSeries(movie) ? 'tv_' : 'film_')+
            (movie.id || movie.imdb_id || movie.kp_id || cardTitle(movie)+'_'+(movie.release_date || movie.first_air_date || ''));
    }
    function timelineHash(movie,season,episode) {
        var key = historyKeyFor(movie);
        if (episode != null) key += '_s'+season+'_e'+episode;
        return lampa.Utils.hash(key);
    }
    function timelineLink(movie,season,episode) {
        if (!lampa.Timeline.link) return null;
        // Lampa determines the media type from original_name.
        var card = isSeries(movie) && !movie.original_name ?
            Object.assign({},movie,{original_name:cardTitle(movie) || ' '}) : movie;
        return lampa.Timeline.link(card,season,episode);
    }
    function timelineFilename() {
        if (lampa.Timeline && lampa.Timeline.filename) return lampa.Timeline.filename();
        var permit = lampa.Account && lampa.Account.Permit;
        var profile = permit && permit.sync && permit.account && permit.account.profile;
        return profile && profile.id != null ? 'file_view_'+profile.id : 'file_view';
    }
    function episodeKey(season,episode) { return season+'x'+episode; }
    function hasProgress(road) { return road && (road.time > 0 || road.percent > 0); }
    function timelineFor(movie,season,episode,record) {
        if (!lampa.Timeline || !lampa.Utils || !lampa.Utils.hash || (isSeries(movie) && episode == null)) return null;
        var road = lampa.Timeline.view(timelineHash(movie,season,episode),timelineLink(movie,season,episode));
        if (lampa.Timeline.filename || record) {
            // Keep the original hash and save handler while resuming the newest linked position.
            record = record || {};
            road.percent = +record.percent || 0;
            road.time = +record.time || 0;
            road.duration = +record.duration || 0;
            road.updated = +record.updated || 0;
        }
        return road;
    }
    function watchHistory(movie,knownEpisodes) {
        var records = new Map(), latest, ambiguous = false;
        if (!lampa.Timeline || !lampa.Utils || !lampa.Utils.hash) return {records:records};

        var series = isSeries(movie), filename = timelineFilename();
        var stored = lampa.Storage.get(filename,'{}') || {};
        var link = timelineLink(movie,1,1);
        var local = lampa.Storage.get(filename+'_'+historyKeyFor(movie),'{}');
        var legacy = lampa.Storage.get(historyKeyFor(movie),'{}');
        var remembered = local && local.episode != null ? local : filename === 'file_view' && legacy;
        function add(season,episode,road,canonical) {
            if (!road) return;
            if (series && (season == null || season === '' || !Number.isInteger(+season) || +season < 0 ||
                episode == null || episode === '' || !Number.isInteger(+episode) || +episode < 1)) return;
            if (series) { season = +season; episode = +episode; }
            var key = episodeKey(season,episode), previous = records.get(key);
            road = typeof road === 'number' ? {percent:road} : road;
            var updated = +road.updated || 0;
            if (!previous || updated > previous.updated || (canonical && updated === previous.updated)) {
                records.set(key,{season:season,episode:episode,road:road,updated:updated});
            }
        }
        if (link) Object.keys(stored).forEach(function (hash) {
            var road = stored[hash];
            if (road && road.card === link.card) {
                if (series) add(road.season,road.episode,road);
                else add(undefined,undefined,road);
            }
        });
        function addKnown(season,episode) {
            if (series && (season == null || episode == null)) return;
            var road = stored[timelineHash(movie,season,episode)];
            if (road && (!road.card || link && link.card === road.card)) add(season,episode,road,true);
            else if (!lampa.Timeline.filename && filename === 'file_view' && !road) {
                var legacyRoad = timelineFor(movie,season,episode);
                if (hasProgress(legacyRoad)) add(season,episode,legacyRoad,true);
            }
        }
        if (series) {
            (Array.isArray(movie.seasons) ? movie.seasons : []).forEach(function (season) {
                if (!season || season.season_number == null) return;
                for (var episode = 1; episode <= season.episode_count; episode++) addKnown(+season.season_number,episode);
                (season.episodes || []).forEach(function (episode) {
                    if (episode && episode.episode_number != null) addKnown(+season.season_number,+episode.episode_number);
                });
            });
            if (legacy && legacy.episode != null) addKnown(+legacy.season,+legacy.episode);
            if (remembered && remembered.episode != null) addKnown(+remembered.season,+remembered.episode);
            knownEpisodes.forEach(function (row) { addKnown(row.season,row.episode); });
        } else addKnown();
        var watched = Array.from(records.values()).filter(function (entry) { return hasProgress(entry.road); });
        watched.forEach(function (entry) {
            if (entry.updated && (!latest || entry.updated > latest.updated)) latest = entry;
        });
        if (!latest && remembered) {
            var candidate = records.get(episodeKey(+remembered.season,+remembered.episode));
            if (candidate && hasProgress(candidate.road)) latest = candidate;
        }
        if (!latest && watched.length === 1) latest = watched[0];
        if (!latest && watched.length > 1) ambiguous = true;
        return {latest:latest,records:records,ambiguous:ambiguous};
    }
    function playbackTimeline(movie,season,episode) {
        var history = watchHistory(movie,[{season:season,episode:episode}]);
        var entry = history.records.get(episodeKey(season,episode));
        var timeline = timelineFor(movie,season,episode,entry && entry.road);
        if (timeline) {
            var save = timeline.handler, filename = timelineFilename();
            var localKey = filename+'_'+historyKeyFor(movie);
            timeline.handler = function (percent,time,duration) {
                if (filename !== timelineFilename()) return;
                if (episode != null && (time > 0 || percent > 0)) {
                    var previous = lampa.Storage.get(localKey,'{}');
                    if (!previous || previous.season !== season || previous.episode !== episode) {
                        lampa.Storage.set(localKey,{season:season,episode:episode});
                    }
                }
                save(percent,time,duration);
            };
        }
        return timeline;
    }
    function startWatching(video,movie,season,episode,transition) {
        var timeline = playbackTimeline(movie,season,episode);
        if (timeline) { video.card = movie; video.timeline = timeline; }
        if (episode != null) { video.season = season; video.episode = episode; }
        if (transition) return transition.ready(video);
        lampa.Player.play(video);
        return video;
    }
    function playSeason(rows,selected,selectionCurrent) {
        var player = lampa.Player, active, activeIndex;
        function makeEntry(row,index) {
            var entry = {season:row.season,episode:row.episode,title:'S'+row.season+' · E'+row.episode+' — '+row.title};
            entry.url = function (next) {
                var previous = active;
                function current() { return player.opened() && player.playdata() === previous; }
                row.action({
                    current:current,
                    failed:function (message) {
                        if (current()) { player.close(); lampa.Noty.show(message || 'Не удалось загрузить серию'); }
                    },
                    ready:function (video) {
                        if (!current()) return;
                        playlist[activeIndex] = makeEntry(rows[activeIndex],activeIndex);
                        Object.assign(entry,video);
                        active = entry;
                        activeIndex = index;
                        next();
                        return entry;
                    }
                });
            };
            return entry;
        }
        var playlist = rows.map(makeEntry);
        selected.action({selectionCurrent:selectionCurrent,ready:function (video) {
            if (selectionCurrent && !selectionCurrent()) return;
            activeIndex = rows.indexOf(selected);
            playlist[activeIndex] = video;
            active = video;
            player.play(video);
            if (player.playlist) player.playlist(playlist);
            return video;
        }});
    }
    function collapsPlayback(title, media, url, quality,movie,season,episode,transition) {
        var video = { title: title, url: url, launch_player: 'lampa' };
        if (quality) video.quality = quality;
        if (media.audio && Array.isArray(media.audio.names)) {
            video.translate = { tracks: media.audio.names.map(function (name) {
                return { language: withQuality(typeof name === 'string' ? name.replace(/[<>]/g, '').slice(0, 120) : '',media.maxQuality) };
            }) };
        }
        startWatching(video,movie,season,episode,transition);
    }

    function collapsDash(media,done,film) {
        var dash = media.dasha || media.dash;
        var validDash = typeof dash === 'string' &&
            /^https:\/\/(?:[a-z0-9-]+\.)*interkh\.com\/[a-z0-9_./%-]+\.mpd(?:\?[^\s<>"'#\\]*)?$/i.test(dash);
        if (!validDash || media.dashResolution) { done(media.dashResolution); return; }
        readResponse(dash,4000,function (req) {
            var best = 0, label = '';
            (req.responseText.match(/<Representation\b[^>]*>/gi) || []).forEach(function (tag) {
                var w = /\bwidth="(\d+)"/.exec(tag), h = /\bheight="(\d+)"/.exec(tag);
                if (w && h && +w[1] > best) { best = +w[1]; label = w[1]+'×'+h[1]; }
            });
            return label;
        },function (resolution) {
            if (resolution) {
                media.dashResolution = resolution;
                var size = resolution.split('×');
                media.maxQuality = Math.max(media.maxQuality || 0,qualityTier(+size[0],+size[1]));
            }
            done(resolution);
        },null,film);
    }
    function choosePlayback(title, media, hls, voiceIndex,movie,season,episode,transition) {
        var names = media.audio && media.audio.names;
        function launch(url,quality) {
            if (!Array.isArray(names) || !names.length || !lampa.PlayerVideo || !lampa.Player.listener) {
                collapsPlayback(title, media, url,quality,movie,season,episode,transition);
                return;
            }
            var events = lampa.PlayerVideo.listener;
            var voices = names.map(function (name, index) {
                return { title: String(name).replace(/[<>]/g, ''), action: function () {
                    function clear() {
                        events.remove('tracks', select);
                        lampa.Player.listener.remove('destroy', clear);
                    }
                    function select(event) {
                        if (!event.tracks || !event.tracks[index]) return;
                        clear();
                        event.tracks[index].enabled = true;
                        event.tracks[index].selected = true;
                    }
                    events.follow('tracks', select);
                    lampa.Player.listener.follow('destroy', clear);
                    collapsPlayback(title, media, url,quality,movie,season,episode,transition);
                } };
            });
            if (voices[voiceIndex]) voices[voiceIndex].action();
            else collapsPlayback(title, media, url, quality,movie,season,episode,transition);
        }
        collapsDash(media,function (resolution) {
            if (!resolution) { launch(hls); return; }
            var quality = {};
            quality['HLS' + (media.resolution ? ' · ' + media.resolution : '')] = hls;
            quality['DASH · ' + resolution] = media.dasha || media.dash;
            launch(hls,quality);
        });
    }

    function collapsResult(html, movie) {
        // Read the published player configuration as data. The surrounding code belongs to the provider.
        var start = /\bmakePlayer\(\s*\{/.exec(html);
        if (!start) return null;
        var config = html.slice(start.index + start[0].length).split('</script>')[0];
        if (/^\s*blocked:\s*true\b/m.test(config)) return null;

        if (!isSeries(movie)) {
            var source = /^\s*source:\s*\{([\s\S]*?)^\s*\},?\s*$/m.exec(config);
            if (!source) return null;
            var hls = /^\s*hls:\s*"([^"\r\n]+)"/m.exec(source[1]);
            var url = hls && collapsHls(hls[1]);
            if (!url) return null;
            var audio = /^\s*audio:\s*(\{[^\r\n]+\}),?\s*$/m.exec(source[1]);
            var dash = /^\s*dasha:\s*"([^"\r\n]+)"/m.exec(source[1]);
            return { url: url, dash: dash && dash[1], audio: audio && JSON.parse(audio[1]) };
        }

        var seasons = /^\s*seasons:\s*(\[[^\r\n]*\])\s*[,}]?\s*$/m.exec(config);
        if (!seasons) return null;
        var rows = JSON.parse(seasons[1]).map(function (season) {
            if (!season || season.blocked || !Array.isArray(season.episodes) ||
                !/^[0-9]{1,3}$/.test(season.season)) return null;
            var episodes = season.episodes.filter(function (episode) {
                return episode && !episode.blocked && /^[1-9][0-9]{0,3}$/.test(episode.episode) && collapsHls(episode.hls);
            });
            if (!episodes.length) return null;
            return { number: Number(season.season), episodes: episodes };
        }).filter(Boolean).sort(function (a, b) { return a.number - b.number; });
        return rows.length ? { seasons: rows } : null;
    }

    function collapsRows(movie, result, back) {
        var title = cardTitle(movie);
        if (result.url) {
            return [{
                title: 'Воспроизвести',
                subtitle: result.dash ? 'Выбрать качество и озвучку' : result.resolution || 'HLS',
                action: function () { choosePlayback(title, result, result.url,undefined,movie); }
            }];
        }
        return result.seasons.map(function (season) {
            var name = 'Сезон ' + season.number;
            return {
                title: name,
                subtitle: 'Серий: ' + season.episodes.length,
                action: function () {
                    var episodes = season.episodes.slice().sort(function (a,b) { return a.episode-b.episode; }).map(function (episode) {
                        var label = 'Серия ' + Number(episode.episode);
                        return {
                            title: label,
                            season:+season.number,episode:+episode.episode,
                            action: function (transition) {
                                choosePlayback(title + ' · ' + name + ' · ' + label, episode, episode.hls,undefined,movie,+season.number,+episode.episode,transition);
                            }
                        };
                    });
                    showPicker(name + ' · ' + title, episodes.map(function (row) {
                        return {title:row.title,action:function () { playSeason(episodes,row); }};
                    }), 'content', back);
                }
            };
        });
    }

    function collapsSource(movie, ids, done, current, film, previewOnly) {
        var urls = [];
        ids.forEach(function (id) {
            collapsMirrors.forEach(function (mirror) { urls.push(mirror + id); });
        });
        function next() {
            if (!current()) return;
            if (!urls.length) {
                done(null);
                return;
            }
            readResponse(urls.shift(), 4000, function (request) {
                return collapsResult(request.responseText, movie);
            }, function (result) {
                if (!current()) return;
                if (!result) next();
                else if (result.url) {
                    readResponse(result.url, 4000, function (request) {
                        var manifest = request.responseText;
                        return /^\s*#EXTM3U\b/.test(manifest) ? {responseText:manifest,responseURL:request.responseURL || result.url} : null;
                    }, function (manifest) {
                        if (!current()) return;
                        if (!manifest) next();
                        else {
                            result.masterResponse = manifest;
                            var widest = 0;
                            manifest.responseText.replace(/\bRESOLUTION=(\d+)x(\d+)/g, function (match, width, height) {
                                if (Number(width) > widest) {
                                    widest = Number(width);
                                    result.resolution = width + '×' + height;
                                    result.maxQuality = qualityTier(+width,+height);
                                }
                                return match;
                            });
                            verify(result);
                        }
                    },null,film);
                } else verify(result);
            },null,film);
        }
        function verify(result) {
            var entries = result.url ? [result] : previewOnly ? [result.seasons[0].episodes[0]] :
                [].concat.apply([],result.seasons.map(function (s) { return s.episodes; }));
            anyAvailable(entries,function (entry,checked) {
                checkPlaylist(entry.url || entry.hls,function (ok,tier,minutes) {
                    if (!ok) { checked(false); return; }
                    entry.maxQuality = tier || entry.maxQuality;
                    if (result.url) result.minutes = minutes;
                    collapsDash(entry,function () {
                        result.maxQuality = Math.max(result.maxQuality || 0,entry.maxQuality || 0);
                        checked(true);
                    },film);
                },current,0,entry.masterResponse,film);
            },function (ok) { if (ok) ready(result); else next(); },current);
        }
        function ready(result) {
            done({
                title: 'Collaps',
                media: result,
                subtitle: result.resolution || 'Онлайн-видео',
                quality: function () { return result.maxQuality; },
                minutes: function () { return result.minutes; },
                action: function (back, otherSources) {
                    var title = cardTitle(movie) + ' · Collaps';
                    function show() { showPicker(title, rows, 'content', back); }
                    var rows = collapsRows(movie, result, show);
                    if (otherSources) rows.push({ title: 'Другие источники', action: otherSources });
                    show();
                }
            });
        }
        next();
    }

    function mp4Size(url,done,scope) {
        if (scope && scope.closed) return;
        var xhr = new XMLHttpRequest(), finished = false;
        function finish(size) {
            if (finished) return;
            finished = true;
            if (scope) {
                scope.requests.delete(xhr);
                if (scope.closed) return;
            }
            done(size);
        }
        function videoMime() { return /^video\/mp4\b/i.test(xhr.getResponseHeader('Content-Type') || ''); }
        xhr.open('GET',url,true);
        xhr.responseType = 'arraybuffer';
        xhr.timeout = 7000;
        xhr.setRequestHeader('Range','bytes=0-8191');
        xhr.onprogress = function (e) {
            if (e.loaded > 8192) {
                finish(xhr.status === 200 && videoMime() ? {} : null);
                xhr.abort();
            }
        };
        xhr.onerror = xhr.ontimeout = xhr.onabort = function () { finish(null); };
        xhr.onload = function () {
            if ((xhr.status !== 206 && xhr.status !== 200) || !xhr.response) { finish(null); return; }
            var view = new DataView(xhr.response);
            var mp4 = view.byteLength >= 8 && view.getUint32(4) === 0x66747970;
            if (!view.byteLength || !mp4 && !videoMime()) { finish(null); return; }
            for (var i = 4; i + 8 < view.byteLength; i++) {
                if (view.getUint32(i) !== 0x746b6864) continue;
                var length = view.getUint32(i-4), end = i-4+length;
                if (length < 92 || end > view.byteLength) continue;
                var w = view.getUint32(end-8) >>> 16, h = view.getUint32(end-4) >>> 16;
                if (w && h) { finish({w:w,h:h}); return; }
            }
            finish({});
        };
        if (scope) scope.requests.add(xhr);
        xhr.send();
    }

    function catalogQuery(movie) {
        var title = cardTitle(movie);
        var query = {id:movie.tmdb_id || movie.id, title:title, original_title:movie.original_title || movie.original_name,
            year:String(movie.release_date || movie.first_air_date || '').slice(0,4), serial:isSeries(movie)?1:0,
            imdb_id:movie.imdb_id || (movie.external_ids || {}).imdb_id, kinopoisk_id:movie.kinopoisk_id || movie.kp_id,rjson:true};
        return query;
    }
    function queryString(query) {
        return '?' + Object.keys(query).filter(function (k) { return query[k] || query[k] === 0; })
            .map(function (k) { return k+'='+encodeURIComponent(query[k]); }).join('&');
    }
    function anyAvailable(items,check,done,current) {
        var index = 0;
        function next(ok) {
            if (!current()) return;
            if (ok || index === items.length) done(!!ok);
            else check(items[index++],next);
        }
        next(false);
    }
    function segmentAvailable(url,done,scope) {
        if (scope && scope.closed) return;
        var xhr = new XMLHttpRequest(), finished = false;
        function finish(ok) {
            if (finished) return;
            finished = true;
            if (scope) {
                scope.requests.delete(xhr);
                if (scope.closed) return;
            }
            xhr.abort();
            done(ok);
        }
        xhr.open('GET',url,true);
        xhr.timeout = 5000;
        xhr.responseType = 'arraybuffer';
        xhr.setRequestHeader('Range','bytes=0-1023');
        xhr.onprogress = function (e) {
            if (xhr.status === 200 && e.loaded) finish(/^(video\/|audio\/|application\/octet-stream)/i.test(xhr.getResponseHeader('Content-Type') || ''));
        };
        xhr.onload = function () {
            var bytes = new Uint8Array(xhr.response || []);
            var mime = xhr.getResponseHeader('Content-Type') || '';
            finish((xhr.status === 206 || xhr.status === 200) && bytes.length > 0 &&
                (/^(video\/|audio\/|application\/octet-stream)/i.test(mime) || bytes[0] === 0x47 || bytes.length > 8 && bytes[4] === 0x66 && bytes[5] === 0x74));
        };
        xhr.onerror = xhr.ontimeout = function () { finish(false); };
        if (scope) scope.requests.add(xhr);
        xhr.send();
    }
    function checkPlaylist(url,done,current,depth,master,scope) {
        function parse(r) {
            var lines = r.responseText.trim().split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean);
            if (lines[0] !== '#EXTM3U') return null;
            var base = r.responseURL || url;
            function address(value) {
                var resolved = new URL(value,base);
                return resolved.protocol === 'https:' ? resolved.href : '';
            }
            var streams = [];
            for (var i=0;i<lines.length-1;i++) {
                if (/^#EXT-X-STREAM-INF:/.test(lines[i]) && lines[i+1] && lines[i+1][0] !== '#') {
                    var size = /\bRESOLUTION=(\d+)x(\d+)/.exec(lines[i]);
                    var childUrl = address(lines[i+1]);
                    if (childUrl) streams.push({url:childUrl,tier:size ? qualityTier(+size[1],+size[2]) : 0});
                }
                if (/^#EXTINF:/.test(lines[i])) {
                    var segment = lines.slice(i+1).find(function (line) { return line && line[0] !== '#'; });
                    var seconds = lines.indexOf('#EXT-X-ENDLIST') >= 0 ? lines.reduce(function (sum,line) {
                        return line.indexOf('#EXTINF:') === 0 ? sum + parseFloat(line.slice(8)) : sum;
                    },0) : 0;
                    return segment && {segment:address(segment),minutes:isFinite(seconds) ? Math.round(seconds/60) : 0};
                }
            }
            return {streams:streams.sort(function (a,b) { return b.tier-a.tier; })};
        }
        function inspect(playlist) {
            if (!current()) return;
            if (playlist && playlist.segment) segmentAvailable(playlist.segment,function (ok) { done(ok,0,playlist.minutes); },scope);
            else if (playlist && playlist.streams && !depth) {
                var tier = 0, minutes = 0;
                anyAvailable(playlist.streams,function (child,next) {
                    checkPlaylist(child.url,function (ok,unused,duration) {
                        if (ok) { tier = child.tier; minutes = duration; }
                        next(ok);
                    },current,1,null,scope);
                },function (ok) { done(ok,tier,minutes); },current);
            }
            else done(false);
        }
        if (master) {
            var parsed;
            try { parsed = parse(master); } catch (error) { parsed = null; }
            inspect(parsed);
        }
        else readResponse(url,6000,parse,inspect,null,scope);
    }
    var catalogCache = new Map(), catalogPending = new Map();
    function readCatalog(url,done,scope,timeout) {
        if (scope && scope.closed) return;
        var cache = scope ? scope.catalog : catalogCache;
        var pending = scope ? scope.catalogPending : catalogPending;
        var cached = cache.get(url);
        if (cached && cached.until > Date.now()) { done(cached.data,undefined,cached.status); return; }
        if (pending.has(url)) { pending.get(url).push(done); return; }
        pending.set(url,[done]);
        readResponse(url,timeout || 10000,function (r) { return JSON.parse(r.responseText); },function (data,reason,status,detail) {
            if (data && (data.method === 'play' || Array.isArray(data.data) && data.data.length)) {
                cache.delete(url);
                if (cache.size >= (scope ? 24 : 128)) cache.delete(cache.keys().next().value);
                cache.set(url,{data:data,until:Date.now()+30000,status:status});
            }
            var callbacks = pending.get(url);
            pending.delete(url);
            callbacks.forEach(function (fn) { fn(data,reason,status,detail); });
        },null,scope);
    }
    function z01Address(value,lordFilm) {
        // The published Z01 client lists regional servers. Use HTTPS for requests from Lampa.
        var address = /^https?:\/\/((?:s[1-3]\.)?z01\.online)(\/[^\s<>"'#\\]*)$/i.exec(value || '');
        return address && (lordFilm || !/^s[23]\./i.test(address[1])) ? address : null;
    }
    function z01Attempt(host,data,status,detail,accepted) {
        var outcome = data && (data.accsdb ? 'требуется авторизация' : data.rch ? 'требуется RCH' : '');
        if (!outcome) outcome = detail === 'timeout' ? 'тайм-аут' : detail === 'network' ? 'нет ответа' :
            detail === 'format' ? 'неверный формат' : detail === 'size' ? 'ответ слишком большой' :
                status >= 200 && status < 300 ? (accepted ? 'ответ получен' : 'нет подходящих данных') : '';
        return host.replace(/^https:\/\//,'')+' — '+[status ? 'HTTP '+status : '',outcome].filter(Boolean).join(', ');
    }
    function readZ01(url,done,card,valid,timeout,playback,accept,includeLordFilmReserves) {
        var address = z01Address(url,true);
        var provider = address && /^\/lite\/([a-z0-9]+)(?:\/|\?)/.exec(address[2]);
        if (!provider || provider[1] !== 'lordfilm' && /^s[23]\./i.test(address[1])) { done(null); return; }
        provider = provider[1];
        var preferred = card.hosts[provider] || 'https://'+address[1].toLowerCase();
        var extra = provider === 'lordfilm' && includeLordFilmReserves;
        var hosts = [preferred,preferred === z01Host ? z01Reserve : z01Host];
        if (extra) hosts = [preferred,z01Host,z01Reserve].concat(lordFilmReserves).filter(function (host,index,list) {
            return list.indexOf(host) === index;
        });
        var deadline = Date.now()+timeout+(extra ? lordFilmReserveTime : 0), temporary, previous;
        var attempts = provider === 'lordfilm' || trialZ01Source(provider) ? [] : undefined;
        function next() {
            if (card.closed || !valid()) return;
            var budget = deadline-Date.now();
            if (!hosts.length || budget <= 0) { done(previous,temporary,attempts); return; }
            var host = hosts.shift(), target = host+address[2];
            var limit = hosts.length ? (extra ? Math.min(budget,Math.floor((host === z01Host || host === z01Reserve ? timeout : lordFilmReserveTime)/2)) :
                Math.max(1,Math.floor(budget/2))) : budget;
            function received(data,reason,status,detail) {
                if (card.closed || !valid()) return;
                var accepted = accept(data);
                if (attempts && reason !== 'abort') attempts.push(z01Attempt(host,data,status,detail,accepted));
                if (reason === 'abort') { done(data,reason,attempts); return; }
                if (status === 401 || status === 403) { done(data,'access',attempts); return; }
                if (status === 429) { done(data,attempts ? 'rate' : reason,attempts); return; }
                if (data && (data.rch || data.accsdb)) { done(data,reason,attempts); return; }
                if (accepted) {
                    card.hosts[provider] = host;
                    done(data,undefined,attempts); return;
                }
                previous = data || previous;
                temporary = temporary || reason;
                next();
            }
            if (playback) readResponse(target,limit,function (r) { return JSON.parse(r.responseText); },received,null,playback,2097152);
            else readCatalog(target,received,card,limit);
        }
        next();
    }
    var videoHubApi = 'https://plapi.cdnvideohub.com/api/v1/player/sv/';
    function directVideoHubAvailable() {
        return window.location && window.location.origin === 'https://lampa.stream' && canPlayDirectFile();
    }
    function videoHubPlaylistUrl(id) {
        var match = /^(kp|imdb)\/(tt\d{7,12}|[1-9]\d{0,9})$/.exec(id);
        return match && videoHubApi+'playlist?pub=270&aggr='+match[1]+'&id='+match[2]+'&inct=true';
    }
    function videoHubFile(url) {
        return typeof url === 'string' &&
            /^https:\/\/(?:[a-z0-9-]+\.)+(?:vkuser\.net|okcdn\.ru|vkvideo\.cloud|mycdn\.me)\/[^\s\\<>"#]+$/i.test(url);
    }
    var videoHubFiles = {1080:'mpegFullHdUrl',720:'mpegHighUrl',
        480:'mpegMediumUrl',360:'mpegLowUrl',240:'mpegLowestUrl',144:'mpegTinyUrl'};
    function measureDirectVideo(url,done,scope) {
        var media = document.createElement('video'), finished = false;
        var request = {abort:cleanup};
        function cleanup() {
            if (finished) return false;
            finished = true;
            window.clearTimeout(timer);
            if (scope) scope.requests.delete(request);
            media.onloadedmetadata = media.onerror = null;
            media.removeAttribute('src');
            media.load();
            return true;
        }
        function finish(tier) { if (cleanup()) done(tier); }
        var timer = window.setTimeout(function () { finish(0); },2400);
        media.preload = 'metadata';
        media.muted = true;
        media.setAttribute('playsinline','');
        media.onloadedmetadata = function () { finish(qualityTier(media.videoWidth,media.videoHeight)); };
        media.onerror = function () { finish(0); };
        if (scope) scope.requests.add(request);
        media.src = url;
    }
    var checkedMedia = new Map(), checkingMedia = new Map(), manifestCache = new Map();
    function onlineSource(key,movie,done,current,navigate,sourceName,verify,quick,screenOpen,film,legacyOnly,routeCard,foreground) {
        var base = z01Host+'/lite/'+key;
        var lordFilm = key === 'lordfilm';
        var trial = trialZ01Source(key), reportRoutes = lordFilm || trial;
        var routes = !legacyOnly && routeCard && (routeCard.web || reportRoutes) ? routeCard : null;
        var useExtraReserves = lordFilm && routes && foreground;
        var mediaScope = film || routes, manifests = routes ? routes.manifests : manifestCache;
        var title = cardTitle(movie), query = catalogQuery(movie);
        sourceName = sourceName || names[key] || key;
        var catalogConfirmsSeries = isSeries(movie) && (reportRoutes || key === 'cdnvideohub');
        var ratings = Object.create(null), ratedUrls = Object.create(null), peak = 0, playRequest = 0, pendingPlayback;
        var directPlaylist, pendingPlaylist;
        function cancelPlayback() {
            closeRequests(pendingPlayback);
            pendingPlayback = null;
        }
        function diagnostic(message,attempts) {
            return message+(attempts && attempts.length ? ' '+attempts.join(' · ')+'.' : '');
        }
        function readLocalCatalog(url,callback,scope) {
            readCatalog(url,function (data,reason,status,detail) {
                if (reportRoutes && status === 429) reason = 'rate';
                callback(data,reason,reportRoutes && reason !== 'abort' ?
                    [z01Attempt(z01Host,data,status,detail,!!data)] : undefined);
            },scope);
        }
        function read(url,callback,valid,background) {
            valid = valid || current;
            if (routes) {
                readZ01(url,callback,routes,valid,trial ? 20000 : 8000,null,function (data) {
                    return data && Array.isArray(data.data) && data.data.length &&
                        (query.serial ? data.type !== 'movie' : !/^(season|episode)$/.test(data.type));
                },useExtraReserves && !background);
                return;
            }
            readLocalCatalog(url,function (data,reason,attempts) {
                if (valid()) callback(data,reason,attempts);
            },film);
        }
        function apiUrl(url) {
            if (directPlaylist && typeof url === 'string' && url.indexOf(videoHubApi+'video/') === 0 &&
                /^\d{1,20}$/.test(url.slice((videoHubApi+'video/').length))) return url;
            if (typeof url !== 'string') return '';
            if (routes) {
                var match = z01Address(url,lordFilm), prefix = '/lite/'+key;
                if (!match || match[2].indexOf(prefix) !== 0 || !/^[/?]/.test(match[2].slice(prefix.length))) return '';
                url = 'https://'+match[1]+match[2];
            } else if (url.indexOf(base) !== 0 || !/^[/?]/.test(url.slice(base.length))) return '';
            return url.replace(/([?&])rjson=[^&]*(&|$)/,'$1') + (url.indexOf('?') < 0 ? '?' : '&') + 'rjson=true';
        }
        function mediaUrl(url) {
            if (typeof url !== 'string') return false;
            if (directPlaylist && videoHubFile(url)) return true;
            if (key === 'veoveo' && /^https:\/\/(?:api\.rstprgapipt\.com|[a-z0-9-]+\.mvapspdmpg\.com)\/[^\s\\<>"]+$/i.test(url)) return true;
            var match = /^https:\/\//.test(url) && (routes || reportRoutes) && z01Address(url,lordFilm && routes);
            if (match && lordFilm && /^\/lite\/lordfilm\/video\.(?:m3u8|mpd)(?:\?|$)/.test(match[2])) return true;
            if (match && key === 'mirage' && /^\/lite\/mirage\/(?:video|trans\/[a-z\d-]+)\.m3u8(?:\?|$)/i.test(match[2])) return true;
            if (match && key === 'zetflix' && /^\/lite\/zetflix\/video\.m3u8(?:\?|$)/.test(match[2])) return true;
            return match ? match[2].indexOf('/proxy/') === 0 : /^https:\/\/z01\.online\/proxy\/[^\s<>"]+$/.test(url);
        }
        function unavailable() { lampa.Noty.show('Источник не вернул доступное видео'); }
        function readItem(item,callback,scope,timeout) {
            var url = apiUrl(item.url);
            if (directPlaylist && url.indexOf(videoHubApi+'video/') === 0) {
                var id = url.slice((videoHubApi+'video/').length);
                function resolveMedia(page,reason) {
                    if (scope && scope.closed) return;
                    if (!page || typeof page.vt !== 'string' || !page.vt || page.vt.length > 4096 ||
                        !Array.isArray(page.items) || !page.items.some(function (entry) { return entry && String(entry.vkId) === id; })) {
                        callback(null,reason);
                        return;
                    }
                    readResponse(url+'?vt='+encodeURIComponent(page.vt),timeout || 4500,function (r) {
                        var data = JSON.parse(r.responseText);
                        if (!data || data.status && data.status !== 'STATUS_OK') return null;
                        return data.sources;
                    },function (files,reason) {
                        if (!files) { callback(null,reason); return; }
                        var quality = {};
                        Object.keys(videoHubFiles).reverse().forEach(function (tier) {
                            var file = files[videoHubFiles[tier]];
                            if (videoHubFile(file)) quality[tier+'p'] = file;
                        });
                        var high = [files.mpeg2kUrl,files.mpeg4kUrl,files.mpegQhdUrl].filter(function (file,i,all) {
                            return videoHubFile(file) && all.indexOf(file) === i;
                        }).slice(0,2);
                        checkAll(high,function (file,next) {
                            measureDirectVideo(file,function (tier) {
                                if (tier && !quality[tier+'p']) quality[tier+'p'] = file;
                                next();
                            },scope);
                        },function () {
                            var best = Object.keys(quality).sort(function (a,b) { return parseInt(b,10)-parseInt(a,10); })[0];
                            callback(best ? {method:'play',url:quality[best],quality:quality,directFile:true} : null,reason);
                        });
                    },null,scope,262144);
                }
                // Quality probes share only the in-flight playlist request. Playback gets a new token.
                var probe = scope && (scope === film || film && scope === film.voiceProbe);
                if (probe && pendingPlaylist && pendingPlaylist.scope === scope) { pendingPlaylist.callbacks.push(resolveMedia); return; }
                var pending = probe && {scope:scope,callbacks:[resolveMedia]};
                if (pending) pendingPlaylist = pending;
                readResponse(directPlaylist,timeout || 4500,function (r) { return JSON.parse(r.responseText); },function (page,reason) {
                    if (!probe) { resolveMedia(page,reason); return; }
                    if (pendingPlaylist === pending) pendingPlaylist = null;
                    pending.callbacks.forEach(function (receive) { receive(page,reason); });
                },null,scope,2097152);
                return;
            }
            if (routes) readZ01(url,callback,routes,function () { return (!timeout || current()) && (!scope || !scope.closed); },timeout || 8000,
                timeout && scope,function (data) { return data && data.method === 'play' && mediaUrl(data.url); },useExtraReserves && !!timeout);
            else if (timeout) readResponse(url,timeout,function (r) { return JSON.parse(r.responseText); },function (data,reason,status,detail) {
                callback(data,reason,reportRoutes && reason !== 'abort' ?
                    [z01Attempt(z01Host,data,status,detail,data && data.method === 'play' && mediaUrl(data.url))] : undefined);
            },null,scope);
            else readLocalCatalog(url,callback,scope);
        }
        function qualities(item,label,vast,valid,ready,failed,limit,preferredUrl,scope,metadataOnly) {
            if (!valid()) return;
            if (!item || item.method !== 'play' || !mediaUrl(item.url)) { (failed || unavailable)(); return; }
            var variants = [], useMaster = false;
            var directFile = item.directFile === true && directPlaylist && videoHubFile(item.url);
            function add(w,h,url,probeUrl,manifest) {
                if (mediaUrl(url))
                    variants.push({w:w,h:h,url:url,probeUrl:probeUrl || url,manifest:manifest});
            }
            function deliver(list,master) {
                if (!valid()) return;
                var usable = typeof limit === 'number' ? list.filter(function (v) { return qualityTier(v.w,v.h) <= limit; }) : list;
                var best = usable.find(function (v) { return v.url === preferredUrl; }) || usable[0];
                if (!best) { (failed || unavailable)(); return; }
                var quality = {};
                usable.forEach(function (v) {
                    var tier = qualityTier(v.w,v.h);
                    if (tier && (!quality[tier+'p'] || v === best)) quality[tier+'p'] = v.url;
                });
                ready({title:title+' · '+label,url:master ? hlsUrl(item.url) : best.url,quality:master || !Object.keys(quality).length ? undefined : quality,
                    launch_player:key === 'cdnvideohub' && film && !directFile ? undefined : 'lampa',
                    open4kDirectFile:directFile || undefined, vast:item.vast || vast},usable);
            }
            if (directFile) {
                Object.keys(item.quality).sort(function (a,b) { return parseInt(b,10)-parseInt(a,10); }).forEach(function (label) {
                    add(0,parseInt(label,10),item.quality[label]);
                });
                deliver(variants,false);
                return;
            }
            if (lordFilm && /\.mpd(?:\?|$)/.test(item.url)) {
                add(0,0,item.url,item.url);
                deliver(variants,false);
                return;
            }
            var manifestKey = key+'|'+item.url, entry = !scope && manifests.get(manifestKey);
            if (entry && entry.waiters) { entry.waiters.push(deliver); return; }
            if (entry && entry.until > Date.now()) { deliver(entry.list,entry.useMaster); return; }
            entry = {waiters:[deliver]};
            if (!scope) {
                if (manifests.size >= 256) manifests.delete(manifests.keys().next().value);
                manifests.set(manifestKey,entry);
            }
            function display() {
                variants.sort(function (a,b) { return b.w-a.w || b.h-a.h || Number(b.url === item.url)-Number(a.url === item.url); });
                var waiters = entry.waiters;
                entry.waiters = null; entry.list = variants; entry.useMaster = useMaster;
                entry.until = variants.length ? Date.now()+30000 : 0;
                waiters.forEach(function (fn) { fn(variants,useMaster); });
            }
            var files = Object.keys(item.quality || {}).filter(function (k) {
                return /^\d{3,4}p$/.test(k) && mediaUrl(item.quality[k]);
            }).map(function (k) { return item.quality[k]; }).filter(function (url,i,urls) { return urls.indexOf(url) === i; });
            if (metadataOnly && files.length > 3) files = files.slice(0,3);
            function readPlaylist() {
                readResponse(item.url,8000,function (r) {
                    var lines = r.responseText.trim().split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean);
                    if (lines[0] !== '#EXTM3U') return;
                    useMaster = lines.some(function (line) {
                        return line.indexOf('#EXT-X-MEDIA:') === 0 && /\bTYPE=AUDIO\b/.test(line) && /\bURI="/.test(line);
                    });
                    lines.forEach(function (line,i) {
                        if (/^#EXT-X-STREAM-INF:/.test(line) && lines[i+1] && lines[i+1][0] !== '#') {
                            var size = /\bRESOLUTION=(\d+)x(\d+)/.exec(line);
                            var variant = new URL(lines[i+1],r.responseURL || item.url).href;
                            add(size ? +size[1] : 0,size ? +size[2] : 0,hlsUrl(variant),variant);
                        }
                    });
                    if (!variants.length && lines.some(function (line) { return /^#EXTINF:/.test(line); })) {
                        add(0,0,hlsUrl(item.url),item.url,{responseText:r.responseText,responseURL:r.responseURL || item.url});
                    }
                },display,null,scope,1048576);
            }
            if (!files.length) { readPlaylist(); return; }
            checkAll(files,function (url,next) {
                if (scope && !valid()) return;
                mp4Size(url,function (s) {
                    if (s) add(s.w || 0,s.h || 0,url);
                    next();
                },scope);
            },function () {
                if (scope && !variants.length) readPlaylist();
                else display();
            });
        }
        function hlsUrl(url) {
            // Opaque proxy paths need a format hint for Lampa's HLS engine. Fragments stay on the device.
            return url.indexOf('.m3u8') >= 0 ? url : url.split('#')[0]+'#stream.m3u8';
        }
        function playable(item) {
            return item && (item.method === 'play' ? mediaUrl(item.url) : item.method === 'call' && apiUrl(item.url));
        }
        function labelOf(item) { return item.translate || item.name || item.title || title; }
        var duration = 0;
        function rememberQuality(item,tier) {
            if (!tier) return;
            ratings[item.url] = tier;
            peak = Math.max(peak,tier);
            if (film) {
                var id = key+'|'+item.url;
                if (!film.voiceTiers.has(id) && film.voiceTiers.size >= 128) {
                    film.voiceTiers.delete(film.voiceTiers.keys().next().value);
                }
                film.voiceTiers.set(id,tier);
            }
        }
        function advertisedQuality(item) {
            return Object.keys(item.quality || {}).reduce(function (best,label) {
                if (!mediaUrl(item.quality[label])) return best;
                if (/^4k$/i.test(label)) return Math.max(best,2160);
                var match = /^(\d{3,4})p$/i.exec(label);
                return match ? Math.max(best,+match[1]) : best;
            },0);
        }
        function readVoiceQuality(item,scope,valid,done) {
            function report(tier) {
                if (!valid()) return;
                rememberQuality(item,tier);
                done();
            }
            function inspect(media) {
                if (!valid()) return;
                if (!media || media.method !== 'play' || !mediaUrl(media.url)) { report(0); return; }
                if (key === 'lordfilm') {
                    qualities(media,'',null,valid,function (video,variants) {
                        report(variants.reduce(function (best,v) { return Math.max(best,qualityTier(v.w,v.h)); },0));
                    },function () { report(0); },undefined,undefined,scope,true);
                    return;
                }
                var declared = advertisedQuality(media);
                if (declared) { report(declared); return; }
                readResponse(media.url,4000,function (r) {
                    if (!/^\s*#EXTM3U\b/.test(r.responseText)) return 0;
                    var best = 0;
                    r.responseText.replace(/^#EXT-X-STREAM-INF:[^\r\n]*\bRESOLUTION=(\d+)x(\d+)/gm,function (line,w,h) {
                        best = Math.max(best,qualityTier(+w,+h));
                        return line;
                    });
                    return best;
                },report,null,scope,262144);
            }
            if (!valid()) return;
            var declared = film.voiceTiers.get(key+'|'+item.url) || (key !== 'lordfilm' && advertisedQuality(item));
            if (declared) report(declared);
            else if (item.method === 'play') inspect(item);
            else readItem(item,inspect,scope,4000);
        }
        function loadVoiceQualities(items,done) {
            var scope = film.voiceProbe = {requests:new Set()};
            function valid() { return !scope.closed && current(); }
            function finish() {
                if (scope.closed) return;
                closeRequests(scope);
                if (current()) done();
            }
            scope.timer = window.setTimeout(finish,8500);
            checkAll(items,function (item,next) {
                readVoiceQuality(item,scope,valid,function () {
                    film.qualityChanged(key,peak);
                    next();
                });
            },finish);
        }
        function checkItem(item,cb,valid,sampleOnly) {
            valid = valid || current;
            if (!valid()) return;
            var id = key+'|'+item.url;
            var cachedMedia = mediaScope ? mediaScope.checkedMedia : checkedMedia;
            var pendingMedia = mediaScope ? mediaScope.checkingMedia : checkingMedia;
            function receive(result) {
                if (!valid()) return;
                if (result) {
                    ratings[item.url] = result.tier;
                    rememberQuality(item,result.tier);
                    ratedUrls[item.url] = result.url;
                    peak = Math.max(peak,result.tier);
                    if (peak && !film) qualityCache(movie,key,qualityLabel(peak)+(isSeries(movie) ? ' · по проверенной серии' : ''));
                    if (result.minutes) duration = result.minutes;
                }
                cb(!!result);
            }
            var cached = cachedMedia.get(id);
            if (cached && cached.until > Date.now()) { receive(cached); return; }
            if (pendingMedia.has(id)) { pendingMedia.get(id).push(receive); return; }
            pendingMedia.set(id,[receive]);
            function finish(result) {
                if (result) {
                    result.until = Date.now()+30000;
                    if (cachedMedia.size >= 256) cachedMedia.delete(cachedMedia.keys().next().value);
                    cachedMedia.set(id,result);
                }
                var callbacks = pendingMedia.get(id) || [];
                pendingMedia.delete(id);
                callbacks.forEach(function (fn) { fn(result); });
            }
            function pendingProbe() { return true; }
            function check(media) {
                qualities(media,'',null,pendingProbe,function (video,variants) {
                    var selected = variants[0], minutes = 0;
                    function rated(ok) {
                        finish(ok ? {tier:selected ? qualityTier(selected.w,selected.h) : 0,url:selected ? selected.url : video.url,minutes:minutes} : null);
                    }
                    if (video.url.indexOf('.m3u8') >= 0) anyAvailable(variants,function (v,next) {
                        checkPlaylist(v.probeUrl,function (ok,unused,value) {
                            if (ok) { selected = v; minutes = value; }
                            next(ok);
                        },pendingProbe,0,v.manifest,mediaScope);
                    },rated,pendingProbe);
                    else rated(true);
                },function () { finish(null); },undefined,undefined,mediaScope,sampleOnly);
            }
            if (item.method === 'play') check(item);
            else readItem(item,check,mediaScope);
        }
        function playVoices(choices,initial,caption,transition,loadingVoices) {
            var active = initial, revision = 0, work, resume, request = ++playRequest;
            var videoAttempts;
            function tracks() {
                return choices.map(function (v,i) {
                    return {get name() { return withQuality(String(v.label).replace(/[<>]/g,''),ratings[v.item.url]); },ignore_translate:true,selected:i === active,
                        onSelect:function () { select(i); }};
                });
            }
            function refreshTracks() {
                if (!work || !current() || !lampa.Player.playdata || lampa.Player.playdata() !== work || choices.length < 2) return;
                work.voiceovers = tracks();
                if (lampa.PlayerPanel && lampa.PlayerPanel.setTracks) lampa.PlayerPanel.setTracks(work.voiceovers);
            }
            function mark(index) {
                (work && work.voiceovers || []).forEach(function (track,i) { track.selected = track.enabled = i === index; });
            }
            function select(index,playbackFailure) {
                if (work) {
                    mark(active);
                    if (index === active) return;
                }
                var ticket = ++revision, choice = choices[index];
                if (film) closeRequests(film.playback);
                cancelPlayback();
                var playback;
                if (film || quick || directPlaylist) {
                    playback = pendingPlayback = {requests:new Set()};
                    if (film) film.playback = playback;
                }
                function valid() {
                    return (!playback || !playback.closed) && current() && request === playRequest && ticket === revision &&
                        (work ? lampa.Player.opened() && lampa.Player.playdata() === work :
                            !transition || (!transition.current || transition.current()) &&
                            (!transition.selectionCurrent || transition.selectionCurrent()));
                }
                function failed(reason,attempts) {
                    if (!valid()) return;
                    playbackFailure = playbackFailure || reason;
                    if (reportRoutes && attempts && attempts.length) videoAttempts = attempts;
                    if (playback) window.clearTimeout(playback.timer);
                    var tryVoice = !trial || !playbackFailure;
                    if (tryVoice && !work && caption && index+1 < choices.length && (!playback || index < initial+2)) {
                        select(index+1,playbackFailure);
                        return;
                    }
                    if (tryVoice && playback && !work && caption && loadingVoices && index < initial+2) {
                        resume = function (pending) {
                            if (!valid()) return;
                            if (index+1 < choices.length) { resume = null; select(index+1,playbackFailure); }
                            else if (!pending) { resume = null; loadingVoices = false; failed(reason); }
                        };
                        playback.timer = window.setTimeout(function () { if (resume) resume(false); },3000);
                        return;
                    }
                    if (playback) closeRequests(playback);
                    var message = playbackFailure === 'temporary' || playbackFailure === 'rate' ?
                        sourceName+' временно не отдаёт видео. Попробуйте позже.' :
                        playbackFailure === 'access' ? sourceName+' отказал в доступе к этому видео.' : sourceName+' не вернул ссылку на видео.';
                    if (reportRoutes) message = diagnostic(message,videoAttempts);
                    if (!work && transition && transition.failed) transition.failed(message);
                    else lampa.Noty.show(message);
                }
                var retried = false;
                function recover(activeWork,reload) {
                    if (retried || index !== active || !valid() || work !== activeWork || activeWork.error !== recover) return;
                    retried = true;
                    playback.timer = window.setTimeout(failed,12000+(useExtraReserves ? lordFilmReserveTime : 0));
                    var selectedQuality = Object.keys(activeWork.quality || {}).find(function (name) {
                        return activeWork.quality[name] === activeWork.url;
                    });
                    function refresh(item,reason,attempts) {
                        if (reportRoutes && (!item || item.method !== 'play' || !mediaUrl(item.url))) { failed(reason,attempts); return; }
                        qualities(item,choice.label,choice.item.vast,valid,function (video) {
                            window.clearTimeout(playback.timer);
                            activeWork.url = video.quality && video.quality[selectedQuality] || video.url;
                            activeWork.quality = video.quality;
                            if (lampa.PlayerPanel && lampa.PlayerPanel.quality) lampa.PlayerPanel.quality(video.quality || {},activeWork.url);
                            reload(activeWork.url);
                        },failed,undefined,undefined,playback);
                    }
                    if (choice.item.method === 'call') readItem(choice.item,refresh,playback,7000);
                    else refresh(choice.item);
                }
                function resolve(item,reason,attempts) {
                    if (!valid()) return;
                    if (!item || item.method !== 'play' || !mediaUrl(item.url)) { failed(reason,attempts); return; }
                    var label = caption || choice.label;
                    function launch(video,variants) {
                        if (!valid()) return;
                        videoAttempts = null;
                        if (playback) window.clearTimeout(playback.timer);
                        if (film && playback) {
                            rememberQuality(choice.item,variants.reduce(function (best,variant) {
                                return Math.max(best,qualityTier(variant.w,variant.h));
                            },0));
                            film.qualityChanged(key,peak);
                        }
                        if (!work) {
                            if (video.open4kDirectFile && !directFilePlayer()) { failed('temporary'); return; }
                            active = index;
                            if (choices.length > 1) video.voiceovers = tracks();
                            if (playback && choice.item.method === 'call') video.error = recover;
                            work = startWatching(video,movie,caption ? +choice.item.s : undefined,caption ? +choice.item.e : undefined,transition);
                            return;
                        }
                        var size = Object.keys(work.quality || {}).filter(function (k) { return work.quality[k] === work.url; })[0];
                        var url = video.quality && video.quality[size] || video.url;
                        work.quality = video.quality;
                        if (playback) work.error = choice.item.method === 'call' ? recover : undefined;
                        lampa.PlayerPanel.quality(video.quality || {},url);
                        active = index;
                        mark(active);
                        lampa.PlayerPanel.listener.send('quality',{url:url,name:video.quality && video.quality[size] ? size : ''});
                    }
                    if (!playback) {
                        qualities(item,label,choice.item.vast,valid,launch,failed,ratings[choice.item.url],ratedUrls[choice.item.url]);
                        return;
                    }
                    window.clearTimeout(playback.timer);
                    var probe = playback.probe = {requests:new Set()};
                    function complete(video,variants) {
                        if (probe.closed || !valid()) return;
                        closeRequests(probe);
                        if (!video) {
                            // The resolver already supplied a permitted URL. Reading a manifest or
                            // HTTP range for quality metadata must not be a condition for playback.
                            var hls = item.hls === true || item.quality && item.quality.auto === item.url && !/\.(?:mp4|mpd)\b/i.test(item.url);
                            video = {title:title+' · '+label,url:hls ? hlsUrl(item.url) : item.url,
                                launch_player:key === 'cdnvideohub' && film ? undefined : 'lampa',vast:item.vast || choice.item.vast};
                            variants = [];
                        }
                        launch(video,variants);
                    }
                    probe.timer = window.setTimeout(complete,4000);
                    qualities(item,label,choice.item.vast,valid,complete,function () { complete(); },
                        undefined,undefined,probe);
                }
                if (playback) {
                    if (!valid()) return;
                    var timeout = trial ? 20000 : caption ? 4500 : 10000;
                    playback.timer = window.setTimeout(function () {
                        if (valid()) failed('temporary');
                        else closeRequests(playback);
                    },timeout+100+(useExtraReserves ? lordFilmReserveTime : 0));
                    if (choice.item.method === 'play') resolve(choice.item);
                    else readItem(choice.item,resolve,playback,timeout);
                    return;
                }
                if (key === 'lordfilm' && caption) {
                    var resolver = choice.item.method === 'call' && apiUrl(choice.item.url);
                    var cached = resolver && catalogCache.get(resolver);
                    var media = cached ? cached.data : choice.item;
                    checkedMedia.delete(key+'|'+choice.item.url);
                    manifests.delete(key+'|'+media.url);
                    if (resolver) catalogCache.delete(resolver);
                }
                checkItem(choice.item,function (ok) {
                    if (!ok) { failed(); return; }
                    if (choice.item.method === 'play') resolve(choice.item);
                    else readItem(choice.item,resolve,film);
                },valid);
            }
            select(initial);
            return function (incoming,pending) {
                var added = incoming.filter(function (v) { return !choices.some(function (c) { return c.item.url === v.item.url; }); });
                if (added.length) {
                    choices = choices.concat(added);
                    refreshTracks();
                }
                loadingVoices = pending;
                if (resume) resume(pending);
            };
        }
        function episodeRows(page,complete,stillHere) {
            var groups = {}, voices = (page.voice || []).filter(function (v) { return apiUrl(v.url); });
            function collect(data,label,rank) {
                (data && data.data || []).forEach(function (ep) {
                    if (!playable(ep) || !/^\d+$/.test(ep.s) || !/^\d+$/.test(ep.e)) return;
                    var id = ep.s+'x'+ep.e;
                    var group = groups[id] || (groups[id] = {season:+ep.s,episode:+ep.e,voices:[]});
                    group.name = group.name || ep.episode_name || ep.name || ep.title;
                    group.overview = group.overview || ep.overview || ep.description;
                    group.still = group.still || ep.still_path;
                    if (!group.voices.some(function (v) { return v.item.url === ep.url; }))
                        group.voices.push({item:ep,label:label || ep.translate || 'Основная',rank:rank});
                });
            }
            var selected = voices.filter(function (v) { return v.active; })[0];
            collect(page,selected && selected.name,0);
            var pending = voices.filter(function (v) { return !v.active; }), remaining = pending.length, next = 0;
            function finish() {
                complete(Object.keys(groups).map(function (id) { return groups[id]; }).sort(function (a,b) {
                    return a.season-b.season || a.episode-b.episode;
                }).map(function (g) {
                    var caption = 'Сезон '+g.season+' · Серия '+g.episode;
                    g.voices.sort(function (a,b) { return a.rank-b.rank; });
                    return {season:g.season,episode:g.episode,title:g.name || 'Серия '+g.episode,overview:g.overview,still:g.still,subtitle:sourceName,
                        action:function (transition) {
                            if (!current() || (stillHere && !stillHere())) return;
                            g.append = playVoices(g.voices.slice(),0,caption,transition,remaining > 0);
                        }};
                }));
            }
            function worker() {
                if (next >= pending.length) return;
                var i = next++, v = pending[i];
                read(apiUrl(v.url),function (data) {
                    collect(data,v.name,i+1);
                    remaining--;
                    Object.keys(groups).forEach(function (id) { var g = groups[id]; if (g.append) g.append(g.voices,remaining > 0); });
                    if (!remaining) finish(); else worker();
                },undefined,true);
            }
            if (!remaining) finish();
            else {
                if (stillHere && Object.keys(groups).length) finish();
                for (var i=0;i<Math.min(3,pending.length);i++) worker();
            }
        }
        function resultFor(data,cb) {
            if (data && (data.rch || data.accsdb)) {
                cb({title:sourceName,rows:[],notice:data.rch ? 'Сервер требует соединение RCH для этого источника.' : 'Сервер требует авторизацию для этого источника.'});
                return;
            }
            if (verify && data && data.type === 'similar') {
                var matches = (Array.isArray(data.data) ? data.data : []).filter(function (row) {
                    return row && apiUrl(row.url) && query.year && String(row.year) === query.year &&
                        [title,query.original_title].some(function (name) { return name && String(row.title).trim().toLowerCase() === name.trim().toLowerCase(); });
                });
                if (matches.length !== 1) { cb(null); return; }
                read(apiUrl(matches[0].url),function (child,reason,attempts) {
                    if (child && child.type !== 'similar') resultFor(child,function (result,cause,nestedAttempts) {
                        cb(result,cause || reason,nestedAttempts || attempts);
                    }); else cb(null,reason,attempts);
                });
                return;
            }
            if (data && (isSeries(movie) && data.type === 'movie' || !isSeries(movie) && /^(season|episode)$/.test(data.type))) { cb(null); return; }
            if (data && data.type === 'season' && Array.isArray(data.data)) {
                var seasonPages = Object.create(null);
                var seasons = data.data.filter(function (s) { return apiUrl(s.url); }).map(function (s) {
                    var number = s.s != null ? s.s : (/[?&]s=(\d+)/.exec(s.url) || /\b(\d+)\b/.exec(labelOf(s)) || [])[1];
                    return {number:Number(number),label:labelOf(s),load:function (loaded,stillHere) {
                        if (seasonPages[s.url]) { episodeRows(seasonPages[s.url],loaded,stillHere); return; }
                        function load(retried) {
                            read(apiUrl(s.url),function (page,reason,attempts) {
                                if (stillHere && !stillHere()) return;
                                if (reason === 'access') { loaded([],diagnostic(sourceName+' отказал в доступе к этому сезону.',attempts)); return; }
                                if (reason === 'temporary' || reason === 'rate') {
                                    if (reason !== 'rate' && !routes && !retried && /^(cdnvideohub|lordfilm)$/.test(key)) load(true);
                                    else loaded([],diagnostic(sourceName+' временно не отвечает. Выберите этот сезон ещё раз, чтобы повторить загрузку.',attempts));
                                    return;
                                }
                                if (reportRoutes && (!page || page.rch || page.accsdb || !Array.isArray(page.data) || !page.data.length)) {
                                    loaded([],diagnostic(sourceName+' не вернул список серий этого сезона.',attempts));
                                    return;
                                }
                                episodeRows(page || {},loaded,stillHere);
                            });
                        }
                        load(false);
                    }};
                });
                if (seasons.length) {
                    if (!verify || quick) {
                        var series = {title:sourceName,seasons:seasons,quality:function () { return peak; },cancelPlayback:cancelPlayback};
                        series.preview = function (valid,next) {
                            var samples = data.data.filter(function (s) { return apiUrl(s.url); }).slice(0,2);
                            anyAvailable(samples,function (season,checked) {
                                read(apiUrl(season.url),function (page) { previewPage(page,valid,checked); },valid);
                            },next,valid);
                        };
                        if (!reportRoutes) series.probeQuality = function (update) {
                            var first = data.data.find(function (s) { return apiUrl(s.url); });
                            read(apiUrl(first.url),function (page) { probeEpisodeQuality(page,update); },screenOpen || current);
                        };
                        cb(series); return;
                    }
                    anyAvailable(data.data.filter(function (s) { return apiUrl(s.url); }),function (s,next) {
                        read(apiUrl(s.url),function (page) {
                            if (page) seasonPages[s.url] = page;
                            checkEpisodes(page,next);
                        });
                    },function (ok) { cb(ok ? {title:sourceName,seasons:seasons,quality:function () { return peak; }} : null); },current);
                    return;
                }
            }
            if (data && data.type === 'episode') {
                function episodes(ok) {
                    if (ok) episodeRows(data,function (rows) { cb({title:sourceName,rows:rows,quality:function () { return peak; },
                        cancelPlayback:cancelPlayback,
                        preview:function (valid,next) { previewPage(data,valid,next); },
                        probeQuality:reportRoutes ? null : function (update) { probeEpisodeQuality(data,update); }}); }); else cb(null);
                }
                if (verify && !quick) checkEpisodes(data,episodes); else episodes(true);
                return;
            }
            function finishMovie() {
                var rows = rowsFor(data);
                if (!rows.length) { cb(null); return; }
                var found = {title:sourceName,rows:rows,quality:function () { return peak; },minutes:function () { return duration; },
                    cancelPlayback:cancelPlayback};
                if (quick) {
                    found.checkOnSelection = true;
                    found.preview = function (valid,next) {
                        previewPage(data,valid,next);
                    };
                    if (film && !film.previewOnly && !trial) found.probeQuality = function (update) {
                        loadVoiceQualities(candidates.filter(function (item) { return !ratings[item.url]; }),function () { update(true); });
                    };
                }
                cb(found);
            }
            var candidates = (data && Array.isArray(data.data) ? data.data : []).filter(playable);
            if (film) {
                candidates.forEach(function (item) {
                    rememberQuality(item,film.voiceTiers.get(key+'|'+item.url) || (key !== 'lordfilm' && advertisedQuality(item)));
                });
                finishMovie();
            } else if (verify && !quick) {
                checkAll(candidates,checkItem,finishMovie);
            }
            else finishMovie();
        }
        function previewPage(page,valid,next) {
            if (!valid()) return;
            var items = (page && Array.isArray(page.data) ? page.data : []).filter(playable).slice(0,2);
            if (catalogConfirmsSeries) {
                next(items.some(function (item) { return /^\d+$/.test(item.s) && /^\d+$/.test(item.e); }));
                return;
            }
            anyAvailable(items,function (item,checked) { checkItem(item,checked,valid,true); },next,valid);
        }
        function probeEpisodeQuality(page,update) {
            var valid = screenOpen || current;
            if (!valid()) return;
            var sample = (page && page.data || []).find(playable);
            var voices = (page && page.voice || []).filter(function (v) { return !v.active && apiUrl(v.url); });
            var seen = Object.create(null);
            function probe(data,next) {
                if (!valid()) return;
                if (!sample) sample = (data && data.data || []).find(playable);
                var item = sample && (data && data.data || []).find(function (ep) {
                    return playable(ep) && +ep.s === +sample.s && +ep.e === +sample.e;
                });
                if (!item || seen[item.url]) { next(); return; }
                seen[item.url] = true;
                checkItem(item,function () { update(false); next(); },valid);
            }
            probe(page,function () {
                checkAll(voices,function (voice,next) {
                    if (!valid()) return;
                    if (peak >= 2160) { next(); return; }
                    readCatalog(apiUrl(voice.url),function (other) { probe(other,next); });
                },function () { update(true); });
            });
        }
        function checkEpisodes(page,next) {
            function checkPage(data,cb) {
                anyAvailable((data && data.data || []).filter(playable),checkItem,cb,current);
            }
            checkPage(page,function (ok) {
                if (ok) { next(true); return; }
                anyAvailable((page && page.voice || []).filter(function (v) { return !v.active && apiUrl(v.url); }),function (v,cb) {
                    read(apiUrl(v.url),function (other) { checkPage(other,cb); });
                },next,current);
            });
        }
        function rowsFor(data) {
            var choices = (data && data.data || []).filter(function (item) {
                return playable(item) && (quick ? ratings[item.url] !== false : !verify || typeof ratings[item.url] === 'number');
            }).map(function (item) { return {item:item,label:labelOf(item)}; });
            return ((data && Array.isArray(data.data)) ? data.data : []).filter(function (item) {
                if (verify) return playable(item) && (quick ? ratings[item.url] !== false : typeof ratings[item.url] === 'number');
                return item && (item.method === 'play' ? mediaUrl(item.url) : apiUrl(item.url));
            }).map(function (item) {
                var label = item.translate || item.name || item.title || title;
                return {id:item.url,title:label,tier:ratings[item.url],get subtitle() {
                    var quality = qualityLabel(ratings[item.url]);
                    if (film) quality = quality ? 'до '+quality : 'Качество не указано';
                    return [sourceName,quality,item.year].filter(Boolean).join(' · ');
                },action:function () {
                    if (playable(item)) {
                        var index = choices.map(function (c) { return c.item; }).indexOf(item);
                        playVoices(choices,index); return;
                    }
                    read(apiUrl(item.url),function (child) {
                        resultFor(child,function (found) {
                            if (found && navigate) navigate(found);
                            else if (found && found.rows) showPicker(sourceName,found.rows,'content');
                            else if (isSeries(movie)) lampa.Noty.show('Источник не вернул серии для этой карточки');
                            else unavailable();
                        });
                    });
                }};
            });
        }
        var search = queryString(query);
        var matchNeeded = (key === 'cdnvideohub' || key === 'veoveo') && !query.kinopoisk_id && query.year;
        var retryWithTitleId = key === 'lordfilm' && !query.kinopoisk_id && !query.imdb_id && /^\d{4}$/.test(query.year);
        function matchCatalog(callback) {
            read('https://z01.online/lite/hdvb'+search,function (catalog,reason) {
                var rows = catalog && catalog.type === 'similar' && Array.isArray(catalog.data) ? catalog.data : [];
                var matches = rows.filter(function (row) {
                    return row && String(row.year) === query.year && [title,movie.original_title,movie.original_name].some(function (name) {
                        return name && String(row.title).trim().toLowerCase() === name.trim().toLowerCase();
                    }) && (routes ? /^https?:\/\/(?:s1\.)?z01\.online\/lite\/hdvb\?/.test(row.url) :
                        /^https:\/\/z01\.online\/lite\/hdvb\?/.test(row.url));
                });
                if (matches.length !== 1) { callback(null,reason); return; }
                var ids = new URL(matches[0].url).searchParams.getAll('kinopoisk_id');
                if (ids.length !== 1 || !/^[1-9]\d{0,9}$/.test(ids[0])) { callback(null); return; }
                read(base+search+'&kinopoisk_id='+ids[0],callback);
            });
        }
        function parseCatalog(data,reason,callback) {
            resultFor(data,function (found,cause,attempts) { callback(found,cause || reason,attempts); });
        }
        function tryDirectVideoHub(ids,legacy) {
            if (!current()) return;
            ids = ids.map(videoHubPlaylistUrl).filter(Boolean);
            function load() {
                if (!ids.length) { legacy(); return; }
                var url = ids.shift();
                readResponse(url,4500,function (r) { return JSON.parse(r.responseText); },function (catalog) {
                    if (!current()) return;
                    if (!catalog || catalog.isSerial !== isSeries(movie) || !Array.isArray(catalog.items)) { load(); return; }
                    var series = catalog.isSerial, pages = new Map(), movies = [];
                    catalog.items.forEach(function (entry) {
                        if (!entry || !/^\d{1,20}$/.test(entry.vkId)) return;
                        var voice = entry.voiceStudio || entry.voiceType;
                        var item = {method:'call',url:videoHubApi+'video/'+entry.vkId,
                            translate:typeof voice === 'string' ? voice.slice(0,120) : 'Основная'};
                        if (!series) { movies.push(item); return; }
                        if (!/^\d{1,3}$/.test(entry.season) || !/^[1-9]\d{0,3}$/.test(entry.episode)) return;
                        item.s = +entry.season;
                        item.e = +entry.episode;
                        if (!pages.has(item.s)) pages.set(item.s,{data:[]});
                        pages.get(item.s).data.push(item);
                    });
                    if (!movies.length && !pages.size) { load(); return; }
                    directPlaylist = url;
                    if (movies.length) { parseCatalog({type:'movie',data:movies},undefined,done); return; }
                    var numbers = Array.from(pages.keys()).sort(function (a,b) { return a-b; });
                    done({title:sourceName,quality:function () { return peak; },cancelPlayback:cancelPlayback,
                        probeQuality:function (update) { probeEpisodeQuality(pages.get(numbers[0]),update); },
                        seasons:numbers.map(function (number) {
                            return {number:number,label:'Сезон '+number,load:function (loaded,stillHere) {
                                episodeRows(pages.get(number),loaded,stillHere);
                            }};
                        })});
                },null,film,2097152);
            }
            load();
        }
        if (key === 'cdnvideohub' && !legacyOnly && quick && directVideoHubAvailable()) {
            resolveMovieIds(movie,function (ids) {
                tryDirectVideoHub(ids,function () {
                    onlineSource(key,movie,done,current,navigate,sourceName,verify,quick,screenOpen,film,true,routeCard);
                });
            });
        } else if (reportRoutes) {
            function report(found,reason,attempts) {
                if (reason === 'abort') { done(null,reason); return; }
                if (found && found.notice) found.notice = diagnostic(sourceName+'. '+found.notice,attempts);
                var message = reason === 'temporary' || reason === 'rate' ? sourceName+' временно не отвечает при загрузке каталога.' :
                    reason === 'access' ? sourceName+' отказал в доступе к каталогу.' :
                        sourceName+' не вернул варианты просмотра для этой карточки.';
                if (found) done(found,reason);
                else done(null,reason,diagnostic(message,attempts));
            }
            if (key === 'zetflix' && !/^[1-9]\d{0,9}$/.test(query.kinopoisk_id)) {
                if (!/^\d{4}$/.test(query.year)) { done(null,sourceName+' требует ID Кинопоиска для этой карточки.'); return; }
                matchCatalog(function (data,reason,attempts) {
                    if (!data && !attempts) { done(null,sourceName+' требует ID Кинопоиска. Точное совпадение не найдено.'); return; }
                    parseCatalog(data,reason,function (found,cause,nestedAttempts) { report(found,cause,nestedAttempts || attempts); });
                });
                return;
            }
            read(base+search,function (data,reason,attempts) {
                if (reason === 'abort' || reason === 'access' || reason === 'rate') { report(null,reason,attempts); return; }
                parseCatalog(data,reason,function (found,cause,nestedAttempts) {
                    attempts = nestedAttempts || attempts;
                    if (!retryWithTitleId || cause === 'abort' || cause === 'access' || cause === 'rate' ||
                        found && (found.notice || found.seasons || found.rows && found.rows.length)) {
                        report(found,cause,attempts);
                        return;
                    }
                    matchCatalog(function (matched,matchReason,retryAttempts) {
                        parseCatalog(matched,retryAttempts ? matchReason : cause,function (result,finalReason,childAttempts) {
                            report(result,finalReason,childAttempts || retryAttempts || attempts);
                        });
                    });
                });
            });
        } else if (film && matchNeeded) {
            var received = false, startedMatch = false, pending = 2, reason, notice;
            function receive(found,cause) {
                if (received) return;
                if (found && (found.seasons || found.rows && found.rows.length)) {
                    received = true;
                    window.clearTimeout(hedge);
                    done(found);
                    return;
                }
                reason = reason || cause;
                if (found && found.notice) notice = found;
                if (!--pending) { received = true; done(notice,reason); }
            }
            function match() {
                if (received || startedMatch || !current()) return;
                startedMatch = true;
                matchCatalog(function (data,cause) { parseCatalog(data,cause,receive); });
            }
            var hedge = window.setTimeout(match,650);
            read(base+search,function (data,cause) {
                parseCatalog(data,cause,function (found,cause) { receive(found,cause); match(); });
            });
        } else if (quick && matchNeeded) {
            var waiting = 2, received = false, failure, notice;
            function accept(data,reason) {
                if (received) return;
                parseCatalog(data,reason,function (found,cause) {
                    if (received) return;
                    waiting--;
                    failure = failure || cause;
                    if (found && found.notice) notice = found;
                    if (found && (found.seasons || found.rows && found.rows.length)) {
                        received = true; done(found);
                    } else if (!waiting) done(notice,failure);
                });
            }
            read(base+search,accept);
            matchCatalog(accept);
        } else read(base+search,function (data,reason) {
            if (matchNeeded && !(data && data.data && data.data.length)) matchCatalog(function (found,cause) {
                parseCatalog(found,cause || reason,done);
            });
            else parseCatalog(data,reason,done);
        });
    }

    function registerSettings() {
        if (lampa.Storage) {
            var saved = lampa.Storage.get('open4k_default_source','');
            if (saved === 'alloha' || saved === 'remux') lampa.Storage.set('open4k_default_source','z01');
            else if (saved && !Object.prototype.hasOwnProperty.call(names,saved))
                lampa.Storage.set('open4k_default_source','cdnvideohub');
        }
        var api = lampa.SettingsApi;
        if (!api) return;
        if (api.getComponent('open4k')) {
            if (!api.removeParams) return;
            api.removeParams('open4k');
        } else api.addComponent({ component: 'open4k', name: menuTitle, icon: icon });
        api.addParam({
            component: 'open4k',
            param: { name: 'open4k_default_source', type: 'select', default: 'cdnvideohub', values: names },
            field: { name: 'Источник по умолчанию', description: 'Открывается при входе в карточку просмотра.' }
        });
    }

    var archiveSamples = [
        {tmdb:'822119',imdb:'tt14513804',kp:'4443920',minutes:118,
            item:'how.to.-train.-your.-dragon.-2025.-multi.-hdr.-2160p.-web.-h-265-lucky.-sanet.-st_20260111',
            file:'Captain.America.Brave.New.World.2025.2160p.SDR.mkv'},
        {tmdb:'58474',imdb:'tt2395695',season:1,episode:1,minutes:46,
            item:'cosmos-a-spacetime-odyssey-2014-ai-2160p-x-265',
            file:'Cosmos A Spacetime Odyssey (2014) EP01 - Standing Up in the Milky Way (AI 2160p x265 10bit) [Multi-Audio] [Multi-Sub].mkv'}
    ];
    function archiveSample(movie) {
        var imdb = movie.imdb_id || (movie.external_ids || {}).imdb_id;
        var tmdb = movie.tmdb_id || ((!movie.source || movie.source === 'tmdb') && movie.id);
        var kp = movie.kinopoisk_id || movie.kp_id;
        return archiveSamples.find(function (sample) {
            return !!sample.episode === isSeries(movie) && (imdb === sample.imdb || String(tmdb) === sample.tmdb ||
                sample.kp && String(kp) === sample.kp);
        });
    }
    function prepareDirectPlayer(url) {
        // Some direct-file CDNs allow ordinary media loads but omit CORS on redirects or ranges.
        var observer;
        function cleanup() {
            if (observer) observer.disconnect();
            document.removeEventListener('loadstart',onLoad,true);
            clearTimeout(timer);
        }
        function matches(video) {
            return video && video.tagName === 'VIDEO' && video.src === url &&
                video.classList.contains('player-video__video');
        }
        function onLoad(event) {
            var video = event.target;
            if (!matches(video)) return;
            cleanup();
            if (!video.hasAttribute('crossorigin')) return;
            video.removeAttribute('crossorigin');
            video.load();
            var resume = video.play();
            if (resume && resume.catch) resume.catch(function () {});
        }
        var timer = setTimeout(cleanup,30000);
        document.addEventListener('loadstart',onLoad,true);
        if (window.MutationObserver && document.body) {
            // Lampa assigns src just after inserting its video element. Set the request mode before loading.
            observer = new window.MutationObserver(function (mutations) {
                for (var i=0;i<mutations.length;i++) {
                    var video = mutations[i].target;
                    if (mutations[i].type === 'attributes' && matches(video)) {
                        video.removeAttribute('crossorigin');
                        cleanup();
                        break;
                    }
                }
            });
            observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['src']});
        }
    }
    function archiveSource(movie,sample,current,done) {
        var url = 'https://archive.org/download/'+sample.item+'/'+encodeURIComponent(sample.file);
        var title = cardTitle(movie)+(sample.episode ? ' · S1:E1' : '');
        var video = document.createElement('video'), finished = false;
        var timer = setTimeout(function () { finish(false); },25000);
        function finish(ok) {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            var tier = qualityTier(video.videoWidth,video.videoHeight), minutes = Math.round(video.duration/60);
            video.onloadeddata = video.onerror = null;
            video.removeAttribute('src');
            video.load();
            if (!current()) return;
            if (!ok || !tier || !minutes || Math.abs(sample.minutes-minutes)>2) { done(null); return; }
            var row = {id:url,season:sample.season,episode:sample.episode,tier:tier,
                title:sample.episode ? 'Серия 1' : 'Воспроизвести',
                subtitle:qualityLabel(tier)+(sample.episode ? ' (AI-апскейл)' : '')+' · '+sample.file.split('.').pop().toUpperCase(),
                action:function (transition) {
                    prepareDirectPlayer(url);
                    startWatching({title:title,url:url,launch_player:'lampa'},movie,sample.season,sample.episode,transition);
                }};
            done({title:names.archive,rows:[row],quality:function () { return row.tier; },minutes:function () { return minutes; }});
        }
        video.preload = 'auto';
        video.muted = true;
        video.onloadeddata = function () { finish(true); };
        video.onerror = function () { finish(false); };
        video.src = url;
        video.load();
    }
    function searchArchive(movie,current,done,film) {
        var query = catalogQuery(movie);
        if (query.serial || !/^\d{4}$/.test(query.year)) { done(null); return; }
        function normalize(text) { return String(text || '').toLowerCase().replace(/ё/g,'е').replace(/[^a-z0-9а-я]+/gi,' ').trim(); }
        var titles = [query.title,query.original_title].map(normalize).filter(Boolean);
        if (!titles.length) { done(null); return; }
        var search = 'mediatype:movies AND year:'+query.year+' AND (language:rus OR language:Russian) AND ('+
            titles.map(function (title) { return 'title:"'+title+'"'; }).join(' OR ')+')';
        readCatalog('https://archive.org/advancedsearch.php?output=json&rows=10&fl[]=identifier&fl[]=title&q='+encodeURIComponent(search),function (data) {
            if (!current()) return;
            var hits = (data && data.response && data.response.docs || []).filter(function (hit) {
                var name = normalize(hit.title);
                return /^[\w.-]+$/.test(hit.identifier) && titles.some(function (title) {
                    return name === title || name === title+' '+query.year;
                });
            }).slice(0,3);
            function next() {
                if (!current()) return;
                var hit = hits.shift();
                if (!hit) { done(null); return; }
                readCatalog('https://archive.org/metadata/'+hit.identifier,function (record) {
                    if (!current()) return;
                    var files = record && record.files || [];
                    var candidates = files.filter(function (f) {
                        if (f.private || !/\.mp4$/i.test(f.name) || +f.length < 600) return false;
                        if (movie.runtime && Math.abs(f.length/60-movie.runtime)>5) return false;
                        var base = normalize(f.name.slice(0,-4));
                        return titles.some(function (title) { return base === title || base.indexOf(title+' ') === 0; }) &&
                            !/(^| )(trailer|teaser|sample|review|interview|трейлер|обзор)( |$)/.test(base);
                    }).sort(function (a,b) { return b.width-a.width; }).slice(0,2);
                    function tryFile() {
                        var f = candidates.shift();
                        if (!f) { next(); return; }
                        archiveSource(movie,{item:hit.identifier,file:f.name,minutes:Math.round(f.length/60)},current,function (result) {
                            if (result) done(result); else tryFile();
                        });
                    }
                    tryFile();
                },film);
            }
            next();
        },film);
    }
    // Store only display metadata. Provider playback URLs can expire independently.
    function qualityCache(movie,key,value,film) {
        if (film) {
            if (value !== undefined) film.quality[key] = value;
            return film.quality[key];
        }
        var storageKey = 'open4k_quality_v1', now = Date.now();
        var id = JSON.stringify([isSeries(movie),movie.source || '',movie.tmdb_id || movie.id || '',
            movie.imdb_id || (movie.external_ids || {}).imdb_id || '',movie.kinopoisk_id || movie.kp_id || '',
            cardTitle(movie),movie.release_date || movie.first_air_date || '',key]);
        var entries = lampa.Storage.get(storageKey,[]);
        if (!Array.isArray(entries)) entries = [];
        var hit = entries.find(function (e) { return e && e.id === id && e.until > now; });
        if (value === undefined) return hit && hit.value;
        if (hit && hit.value === value) return;
        entries = entries.filter(function (e) { return e && e.until > now && e.id !== id; }).slice(-255);
        entries.push({id:id,value:value,until:now+(value ? 1800000 : 60000)});
        lampa.Storage.set(storageKey,entries);
    }
    var hubCatalogCache = new Map(), hubCatalogPending = new Map();
    function hubCatalog(url,valid,done,film) {
        if (film && film.closed) return;
        var cache = film ? film.hubCatalog : hubCatalogCache;
        var pending = film ? film.hubPending : hubCatalogPending;
        var cached = cache.get(url);
        if (cached && cached.until > Date.now()) { done(cached.streams); return; }
        var waiter = {valid:valid,done:done}, waiting = pending.get(url);
        if (waiting) { waiting.push(waiter); return; }
        waiting = [waiter];
        pending.set(url,waiting);
        var deadline = Date.now()+18000;
        function load(attempt) {
            if (!waiting.some(function (w) { return w.valid(); })) { pending.delete(url); return; }
            readResponse(url,Math.min(8000,Math.max(1,deadline-Date.now())),function (r) { return JSON.parse(r.responseText).streams; },function (streams) {
                var busy = Array.isArray(streams) && streams.some(function (s) { return s && !s.url && /server busy/i.test(s.title); });
                if ((busy || !Array.isArray(streams)) && !attempt && Date.now()+2000 < deadline) {
                    window.setTimeout(function () { load(1); },1000); return;
                }
                if (Array.isArray(streams) && streams.some(function (s) { return s && s.url && /\|\s*4khdhub\s*$/i.test(s.title); })) {
                    if (cache.size >= 64) cache.delete(cache.keys().next().value);
                    cache.set(url,{streams:streams,until:Date.now()+30000});
                }
                pending.delete(url);
                waiting.forEach(function (w) { if (w.valid()) w.done(streams,busy || !Array.isArray(streams) ? 'temporary' : undefined); });
            },null,film);
        }
        load(0);
    }
    function usesInnerPlayer() {
        var player = lampa.Storage.field && lampa.Storage.field('player');
        return !player || /^(inner|lampa|html5)$/i.test(player);
    }
    var hubAudioCodecs = {
        A_AAC:['AAC','audio/mp4; codecs="mp4a.40.2"'], A_OPUS:['Opus','audio/webm; codecs="opus"'],
        A_AC3:['AC-3','audio/mp4; codecs="ac-3"'], A_EAC3:['E-AC-3','audio/mp4; codecs="ec-3"'],
        A_TRUEHD:['TrueHD','audio/mp4; codecs="mlpa"'], A_DTS:['DTS','audio/mp4; codecs="dtsc"']
    };
    var audioLanguages = {en:'Английский',eng:'Английский',ru:'Русский',rus:'Русский',uk:'Украинский',ukr:'Украинский',
        hi:'Хинди',hin:'Хинди',ta:'Тамильский',tam:'Тамильский',te:'Телугу',tel:'Телугу',ml:'Малаялам',mal:'Малаялам',
        kn:'Каннада',kan:'Каннада',ja:'Японский',jpn:'Японский',ko:'Корейский',kor:'Корейский'};
    function requestedHubLanguage(language) { return /^(ru|rus|uk|ukr)$/.test(language); }
    function matroskaAudio(buffer) {
        var bytes = new Uint8Array(buffer);
        function vint(offset,end,keepMarker) {
            var marker = 128, width = 1;
            while (marker && !(bytes[offset] & marker)) { marker >>= 1; width++; }
            if (!marker || offset+width > end || keepMarker && width > 4) return;
            var value = keepMarker ? bytes[offset] : bytes[offset] & (marker-1);
            for (var i=1;i<width;i++) value = value*256+bytes[offset+i];
            return {value:value,end:offset+width};
        }
        function elements(start,end,each) {
            while (start < end) {
                var id = vint(start,end,true);
                var size = id && vint(id.end,end,false);
                if (!size) return;
                var stop = size.end+size.value;
                each(id.value,size.end,Math.min(end,stop),stop <= end);
                start = stop;
            }
        }
        function value(start,end) {
            var string = '';
            for (var i=start;i<Math.min(end,start+32);i++) string += String.fromCharCode(bytes[i]);
            return string;
        }
        if (bytes[0] !== 0x1a || bytes[1] !== 0x45 || bytes[2] !== 0xdf || bytes[3] !== 0xa3) return [];
        var tracks = [];
        elements(0,bytes.length,function (type,start,end) {
            if (type !== 0x18538067) return;
            elements(start,end,function (type,start,end,complete) {
                if (type !== 0x1654ae6b || !complete) return;
                elements(start,end,function (type,start,end,complete) {
                    if (type !== 0xae || !complete) return;
                    var track = {default:true}, kind, ietf;
                    elements(start,end,function (type,start,end,complete) {
                        if (!complete) return;
                        if (type === 0x83) kind = bytes[start];
                        if (type === 0x86) track.codec = value(start,end);
                        if (type === 0x22b59c) track.language = value(start,end);
                        if (type === 0x22b59d) ietf = value(start,end);
                        if (type === 0x88) track.default = bytes[start] !== 0;
                    });
                    if (kind === 2 && /^A_[A-Z0-9_/]+$/.test(track.codec || '')) {
                        track.language = (ietf || track.language || '').toLowerCase().split('-')[0];
                        if (!/^[a-z]{2,3}$/.test(track.language)) track.language = 'und';
                        tracks.push(track);
                    }
                });
            });
        });
        return tracks;
    }
    function readHubAudio(url,done,film) {
        var xhr = new XMLHttpRequest(), limit = 131072, finished = false;
        function finish(tracks) {
            if (finished) return;
            finished = true;
            if (film) film.requests.delete(xhr);
            done(tracks);
        }
        xhr.open('GET',url,true);
        xhr.timeout = 6000;
        xhr.responseType = 'arraybuffer';
        xhr.setRequestHeader('Range','bytes=0-'+(limit-1));
        xhr.onprogress = function (event) {
            if (event.loaded > limit || event.lengthComputable && event.total > limit) {
                xhr.abort();
                finish([]);
            }
        };
        xhr.onload = function () {
            var bytes = xhr.response;
            finish(xhr.status === 206 && bytes && bytes.byteLength <= limit ? matroskaAudio(bytes) : []);
        };
        xhr.onerror = xhr.ontimeout = function () { finish([]); };
        xhr.onabort = function () { if (film) film.requests.delete(xhr); };
        if (film) film.requests.add(xhr);
        xhr.send();
        return function () { finished = true; xhr.abort(); };
    }
    function hubAudioSupport(media,track) {
        var codec = hubAudioCodecs[track.codec];
        return !codec || !media.canPlayType ? undefined : !!media.canPlayType(codec[1]);
    }
    function hubTrackName(track,index) {
        var language = audioLanguages[track.language] || (track.language !== 'und' && track.language.toUpperCase()) || 'Дорожка '+(index+1);
        return language+' · '+((hubAudioCodecs[track.codec] || [track.codec.slice(2)])[0]);
    }
    function canPlayDirectFile() {
        var videoPlayer = lampa.PlayerVideo;
        return usesInnerPlayer() && lampa.Platform && lampa.Platform.is('browser') &&
            videoPlayer && videoPlayer.registerTube && lampa.Player.playdata;
    }
    var directFileAdapter;
    function directFilePlayer() {
        if (!canPlayDirectFile()) return false;
        if (!directFileAdapter) {
            directFileAdapter = lampa.PlayerVideo.registerTube({
                name:'Open4K',
                verify:function (url) {
                    var active = lampa.Player.playdata();
                    return active && active.open4kDirectFile && active.url === url;
                },
                create:function (setVideo) {
                    // A plain video can play cross-origin files without CORS. Routing it through
                    // Web Audio normalization would silence those same files in the browser.
                    var media = document.createElement('video');
                    var playback = lampa.Player.playdata();
                    function currentUrl(url) {
                        return url && lampa.Player.playdata() === playback && playback.url === url;
                    }
                    // Lampa schedules the load after creating a custom video. Reject an old
                    // callback's URL before it can request data for a closed episode.
                    var source = Object.getOwnPropertyDescriptor(window.HTMLMediaElement.prototype,'src');
                    Object.defineProperty(media,'src',{
                        configurable:true,
                        get:function () { return source.get.call(media); },
                        set:function (url) { if (!url || currentUrl(url)) source.set.call(media,url); }
                    });
                    function discardStaleLoad(event) {
                        var url = media.getAttribute('src');
                        if (currentUrl(url)) return;
                        event.stopImmediatePropagation();
                        if (url) {
                            media.pause();
                            media.removeAttribute('src');
                            media.load();
                        }
                    }
                    media.addEventListener('loadstart',discardStaleLoad);
                    media.addEventListener('error',discardStaleLoad);
                    media.className = 'player-video__video';
                    media.preload = 'auto';
                    media.setAttribute('playsinline','');
                    media.addEventListener('loadedmetadata',function () {
                        var embedded = media.audioTracks;
                        var info = playback.open4kHubAudio;
                        if (!currentUrl(media.getAttribute('src')) || !embedded || !info || embedded.length !== info.length) return;
                        var requested = playback.open4kHubTrack;
                        if (embedded[requested]) {
                            embedded[requested].enabled = true;
                            return;
                        }
                        var active = Array.prototype.findIndex.call(embedded,function (track) { return track.enabled; });
                        if (active >= 0 && hubAudioSupport(media,info[active]) !== false) return;
                        var supported = info.findIndex(function (track) { return hubAudioSupport(media,track) === true; });
                        if (supported >= 0) embedded[supported].enabled = true;
                    });
                    setVideo(media);
                    return window.$(media);
                }
            });
        }
        return directFileAdapter;
    }
    function hubBrowserPlayback(file,movie) {
        if (!directFilePlayer()) return null;
        var index = 0;
        return {title:cardTitle(movie),url:file.urls[index],launch_player:'lampa',open4kDirectFile:true,
            open4kHubAudio:file.tracks,open4kHubTrack:file.track,
            error:function (active,next) {
                if (index+1 < file.urls.length) {
                    active.url = file.urls[++index];
                    next(active.url);
                }
            }};
    }
    function hubMedia(url,done) {
        var request, media, finished = false;
        function stop() {
            if (finished) return false;
            finished = true;
            if (request) {
                request.onerror = request.ontimeout = request.onload = request.onprogress = null;
                request.abort();
            }
            if (media) {
                media.onloadeddata = media.onerror = null;
                media.pause();
                media.removeAttribute('src');
                media.load();
            }
            return true;
        }
        function finish(address) {
            if (stop()) done(address);
        }
        function decode() {
            if (finished || media) return;
            media = document.createElement('video');
            media.preload = 'auto';
            media.muted = true;
            media.onloadeddata = function () { finish(media.videoWidth ? url : ''); };
            media.onerror = function () { finish(''); };
            media.src = url;
            var decoding = media.play && media.play();
            if (decoding && decoding.catch) decoding.catch(function () {});
        }
        if (usesInnerPlayer()) decode();
        else {
            // External players may handle formats that the HTML video element cannot decode.
            request = new XMLHttpRequest();
            request.open('GET',url,true);
            request.timeout = 12000;
            request.responseType = 'arraybuffer';
            request.setRequestHeader('Range','bytes=0-8191');
            function videoMime() { return /^video\//i.test(request.getResponseHeader('Content-Type') || ''); }
            function address() { return /^https:\/\//i.test(request.responseURL || '') ? request.responseURL : url; }
            request.onprogress = function (event) {
                if (event.loaded > 8192) finish(request.status === 200 && videoMime() ? address() : '');
            };
            request.onload = function () {
                var bytes = new Uint8Array(request.response || []);
                var mkv = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
                var mp4 = bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
                var playable = (request.status === 206 || request.status === 200) && bytes.length >= 8 && (mkv || mp4 || videoMime());
                finish(playable ? address() : '');
            };
            request.onerror = decode;
            request.ontimeout = function () { finish(''); };
            request.send();
        }
        return stop;
    }
    function raceHubMedia(urls,current,done) {
        var pending = new Map(), index = 0, finished = false;
        var timer = window.setTimeout(function () { finish(''); },18000);
        function cancel() {
            finished = true;
            window.clearTimeout(timer);
            pending.forEach(function (stop) { stop(); });
            pending.clear();
        }
        function finish(address) {
            cancel();
            done(address);
        }
        function next() {
            if (finished) return;
            if (!current()) { finish(''); return; }
            while (pending.size < 2 && index < urls.length) start(urls[index++]);
            if (!pending.size) finish('');
        }
        function start(url) {
            pending.set(url,hubMedia(url,function (address) {
                pending.delete(url);
                if (address) finish(address);
                else next();
            }));
        }
        next();
        return cancel;
    }
    function hdHubSource(movie,current,done,film) {
        resolveMovieIds(Object.assign({},movie,{kp_id:null,kinopoisk_id:null}),function (ids) {
            if (!current()) return;
            var id = ids.find(function (value) { return value.indexOf('imdb/') === 0; });
            if (!id) { done(null); return; }
            var imdb = id.slice(5);
            var provider = {provider:'httpstreaming'};
            'http4khdhub httpUHDMovies httpHDHub4u httpMoviesDrive httpMKVCinemas httpCineDoze httpMalluMv httpVixSrc httpMoviesMod httpMoviesLeech httpAnimeFlix http111477 httpXDMovies httpPixeldrain httpMkvBase httpVadapav httpInternetArchive'.split(' ').forEach(function (name) {
                provider[name] = name === 'http4khdhub';
            });
            var config = {DebridServices:[provider],Languages:[],Resolutions:[],Scrapers:[],IndexerScrapers:[],ScrapersConfigured:true};
            var base = 'https://sooti.click/'+encodeURIComponent(JSON.stringify(config))+'/stream/';
            var peak = 0, selectedTier, playRevision = 0, pendingPlayback;
            var browser = usesInnerPlayer() && lampa.Platform && lampa.Platform.is('browser');
            var browserMedia = browser && window.HTMLMediaElement && window.HTMLMediaElement.prototype.canPlayType &&
                document.createElement('video');
            function browserCodec(name) {
                var codec = Object.keys(hubAudioCodecs).find(function (key) { return hubAudioCodecs[key][0] === name; });
                return hubAudioSupport(browserMedia,{codec:codec}) === true;
            }
            function stopPlaybackCheck() {
                if (!pendingPlayback) return;
                pendingPlayback.cancel();
                pendingPlayback = null;
            }
            function cancelPlayback() {
                ++playRevision;
                stopPlaybackCheck();
            }
            function releases(path,valid,ready) {
                hubCatalog(base+path+'.json',valid,function (streams,reason) {
                    if (!valid()) return;
                    var files = (Array.isArray(streams) ? streams : []).filter(function (s) {
                        return s && /^https:\/\/sooti\.click\//i.test(s.url) && /\|\s*4khdhub\s*$/i.test(s.title);
                    }).reduce(function (files,s) {
                        var same = files.find(function (f) { return f.release === s.title && f.name === s.name; });
                        if (same) {
                            if (same.urls.indexOf(s.url) < 0) same.urls.push(s.url);
                            return files;
                        }
                        var label = String(s.name || '');
                        var match = /\b(\d{3,4})p\b/i.exec(label);
                        var tier = /\b(?:4k|uhd)\b/i.test(label) ? 2160 : match ? +match[1] : 0;
                        var size = /\b[\d.,]+\s*(?:GB|MB|TB)\b/i.exec(s.title);
                        var codec = /\b(?:HEVC|[HX][ .-]?265)\b/i.test(s.title) ? 'H.265' :
                            /\b(?:AVC|[HX][ .-]?264)\b/i.test(s.title) ? 'H.264' : '';
                        var audio = [];
                        if (/\bAAC(?![A-Z])/i.test(s.title)) audio.push('AAC');
                        if (/\bOpus\b/i.test(s.title)) audio.push('Opus');
                        if (/\b(?:DDP|DD\+|E[ ._-]?AC[ ._-]?3)(?![A-Z])/i.test(s.title)) audio.push('E-AC-3');
                        var otherAudio = String(s.title).replace(/\bE[ ._-]?AC[ ._-]?3/gi,'');
                        if (/\b(?:AC[ ._-]?3|DD(?=[ ._-]?[25][ .]?[01]))(?![A-Z])/i.test(otherAudio)) audio.push('AC-3');
                        if (/\bDTS(?![A-Z])/i.test(s.title)) audio.push('DTS');
                        if (/\bTrue[ ._-]?HD\b/i.test(s.title)) audio.push('TrueHD');
                        var tagLine = s.title.replace(/\b(?:russian|rus|ukrainian|ukr)[ ._-]+(?:subs?|subtitles?|srt)\b/gi,'')
                            .split(/\b(?:subs?|subtitles?|srt)\b/i)[0];
                        var resolutionTag = /\b(?:\d{3,4}p|4k)\b/i.exec(tagLine);
                        var tags = resolutionTag ? tagLine.slice(resolutionTag.index+resolutionTag[0].length) : tagLine;
                        var languages = (tags.match(/\b(?:English|ENG|Russian|RUS|Hindi|Tamil|Telugu|Malayalam|Kannada|Ukrainian|UKR)\b/gi) || [])
                            .map(function (name) { return {english:'en',eng:'en',russian:'ru',rus:'ru',hindi:'hi',tamil:'ta',
                                telugu:'te',malayalam:'ml',kannada:'kn',ukrainian:'uk',ukr:'uk'}[name.toLowerCase()]; });
                        if (/🇷🇺/.test(tags)) languages.push('ru');
                        if (/🇺🇦/.test(tags)) languages.push('uk');
                        if (/русская озвучка|русский звук/i.test(tags)) languages.push('ru');
                        if (/українська озвучка|український звук/i.test(tags)) languages.push('uk');
                        var wanted = Array.from(new Set(languages.filter(requestedHubLanguage)));
                        if (!wanted.length || browserMedia && (!audio.length || !audio.every(browserCodec))) return files;
                        files.push({url:s.url,urls:[s.url],name:s.name,release:s.title,tier:tier,
                            languages:wanted.map(function (lang) { return audioLanguages[lang]; }),
                            title:[qualityLabel(tier) || 'Без метки качества',codec,audio.join(' / '),size && size[0]].filter(Boolean).join(' · ')});
                        return files;
                    },[]);
                    peak = files.reduce(function (max,f) { return Math.max(max,f.tier); },0);
                    var tiers = Array.from(new Set(files.map(function (f) { return f.tier; }).filter(Boolean)));
                    var labels = tiers.sort(function (a,b) { return b-a; }).map(qualityLabel).join(', ');
                    if (files.length) qualityCache(movie,'hdhub',(labels ? labels+' · по данным каталога' : 'Есть релизы · качество не указано')+
                        (isSeries(movie) ? ' · S'+path.split(':')[1]+' E'+path.split(':')[2] : ''),film);
                    ready(files,reason);
                },film);
            }
            function launch(file,season,episode,transition) {
                if (pendingPlayback && pendingPlayback.file === file) return;
                stopPlaybackCheck();
                var revision = ++playRevision;
                function valid() { return revision === playRevision && current() && (!transition || !transition.current || transition.current()); }
                var browserPlayback = hubBrowserPlayback(file,movie);
                if (browserPlayback) {
                    selectedTier = file.tier;
                    startWatching(browserPlayback,movie,season,episode,transition);
                    return;
                }
                var request = {file:file,season:season,episode:episode};
                pendingPlayback = request;
                request.cancel = raceHubMedia(file.urls,valid,function (address) {
                    if (pendingPlayback === request) pendingPlayback = null;
                    if (!valid()) return;
                    if (!address) {
                        if (transition && transition.failed) transition.failed();
                        else lampa.Noty.show('Не удалось воспроизвести выбранный релиз 4KHDHub');
                        return;
                    }
                    selectedTier = file.tier;
                    prepareDirectPlayer(address);
                    startWatching({title:cardTitle(movie),url:address},movie,season,episode,transition);
                });
            }
            function watchRelease(file,season,episode,transition) {
                if (pendingPlayback && pendingPlayback.file === file) return;
                // Native players get the original file and expose their own track selector.
                if (!browserMedia) {
                    launch(file,season,episode,transition); return;
                }
                stopPlaybackCheck();
                var revision = ++playRevision;
                function valid() { return revision === playRevision && current() && (!transition || !transition.current || transition.current()); }
                function show(tracks) {
                    if (!valid()) return;
                    pendingPlayback = null;
                    file.tracks = tracks;
                    var matching = tracks.map(function (track,index) {
                        return {title:hubTrackName(track,index),index:index,track:track};
                    }).filter(function (row) {
                        return requestedHubLanguage(row.track.language) && hubAudioSupport(browserMedia,row.track) === true;
                    });
                    if (!tracks.length) { launch(file,season,episode,transition); return; }
                    var pick = matching[0];
                    if (!browserMedia.audioTracks) {
                        var defaultTrack = tracks.find(function (track) { return track.default; }) || tracks[0];
                        pick = matching.find(function (row) { return row.track === defaultTrack; });
                    }
                    if (!pick) {
                        if (transition && transition.failed) transition.failed();
                        else lampa.Noty.show('В выбранном релизе нет русской или украинской дорожки для этого плеера');
                        return;
                    }
                    function play(row) {
                        if (valid()) launch(Object.assign({},file,{track:row.index}),season,episode,transition);
                    }
                    if (!browserMedia.audioTracks || matching.length === 1 || transition && transition.current) { play(pick); return; }
                    lampa.Select.show({title:'Звуковые дорожки 4KHDHub',items:matching,
                        onSelect:function (row) {
                            lampa.Controller.toggle('content');
                            play(row);
                        },
                        onBack:function () { lampa.Controller.toggle('content'); }});
                }
                if (file.tracks && file.tracks.length) { show(file.tracks); return; }
                pendingPlayback = {file:file,season:season,episode:episode,cancel:readHubAudio(file.url,show,film)};
            }
            if (!isSeries(movie)) {
                releases('movie/'+imdb,current,function (files,reason) {
                    var rows = files.map(function (f) {
                        return {id:f.url,title:f.title,tier:f.tier,subtitle:[names.hdhub,f.languages.join(', ')].filter(Boolean).join(' · '),
                            action:function () { watchRelease(f); }};
                    });
                    done(rows.length ? {title:names.hdhub,quality:function () { return peak; },rows:rows,cancelPlayback:cancelPlayback} : null,reason);
                });
                return;
            }
            readResponse('https://v3-cinemeta.strem.io/meta/series/'+imdb+'.json',10000,function (r) {
                return JSON.parse(r.responseText).meta.videos;
            },function (videos) {
                if (!current()) return;
                var rows = (Array.isArray(videos) ? videos : []).filter(function (ep) {
                    return ep && ep.season > 0 && ep.episode > 0 && ep.id === imdb+':'+ep.season+':'+ep.episode;
                }).sort(function (a,b) { return a.season-b.season || a.episode-b.episode; }).map(function (ep) {
                    return {season:ep.season,episode:ep.episode,title:'Серия '+ep.episode,subtitle:names.hdhub,
                        action:function (transition) {
                            if (pendingPlayback && pendingPlayback.season === ep.season && pendingPlayback.episode === ep.episode) return;
                            stopPlaybackCheck();
                            var selection = ++playRevision;
                            function valid() { return selection === playRevision && current() && (!transition || !transition.current || transition.current()); }
                            releases('series/'+ep.id,valid,function (files) {
                                if (!files.length) {
                                    if (transition && transition.failed) transition.failed();
                                    else lampa.Noty.show('Источник не вернул видео для этой серии');
                                    return;
                                }
                                function play(file) { if (valid()) watchRelease(file,ep.season,ep.episode,transition); }
                                if (files.length === 1 || transition && transition.current) {
                                    play(files.find(function (f) { return f.tier === selectedTier; }) || files[0]);
                                } else {
                                    lampa.Select.show({title:'4KHDHub · Серия '+ep.episode,items:files,onSelect:play,
                                        onBack:function () { lampa.Controller.toggle('content'); }});
                                }
                            });
                        }};
                });
                done(rows.length ? {title:names.hdhub,rows:rows,quality:function () { return peak; },cancelPlayback:cancelPlayback,
                    preview:function (valid,next) {
                        var latest = watchHistory(movie,rows).latest;
                        var sample = latest && rows.find(function (row) { return row.season === latest.season && row.episode === latest.episode; }) || rows[0];
                        releases('series/'+imdb+':'+sample.season+':'+sample.episode,valid,next);
                    }} : null);
            });
        });
    }
    var z01Script = 'https://z01.online/online.js', z01Waiting;
    function hasZ01() {
        return !!(lampa.Component && lampa.Component.get && lampa.Component.get('lampac_z'));
    }
    function loadZ01(done) {
        if (z01Waiting) { z01Waiting = done; return; }
        if (hasZ01()) { done(true); return; }
        z01Waiting = done;
        var script = document.createElement('script'), finished = false;
        var timer = window.setTimeout(function () { finish(false); },15000);
        function finish(ok) {
            if (finished) return;
            finished = true;
            window.clearTimeout(timer);
            script.onload = script.onerror = null;
            if (!ok && script.parentNode) script.parentNode.removeChild(script);
            var callback = z01Waiting;
            z01Waiting = null;
            callback(ok);
        }
        script.async = true;
        script.src = z01Script;
        script.onload = function () { finish(hasZ01()); };
        script.onerror = function () { finish(false); };
        lampa.Noty.show('Подключаем Z01…');
        (document.head || document.body).appendChild(script);
    }
    function z01Source(movie,current) {
        var supported = lampa.Activity && lampa.Component && lampa.Component.get;
        return {
            quality:function () { return 0; },checkOnSelection:true,
            notice:supported ? '' : 'Эта версия Lampa не поддерживает открытие Z01 из карточки.',
            rows:supported ? [{
                title:hasZ01() ? 'Открыть Z01' : 'Подключить и открыть Z01',
                action:function () {
                    var active = lampa.Activity.active && lampa.Activity.active();
                    loadZ01(function (ok) {
                        if (!current() || lampa.Activity.active && active !== lampa.Activity.active()) return;
                        if (!ok) { lampa.Noty.show('Не удалось подключить Z01. Нажмите ещё раз.'); return; }
                        var card = Object.assign({},movie);
                        card.imdb_id = card.imdb_id || (card.external_ids || {}).imdb_id;
                        card.kinopoisk_id = card.kinopoisk_id || card.kp_id;
                        var title = cardTitle(card);
                        lampa.Activity.push({component:'lampac_z',title:'Z01 · '+title,url:'',
                            movie:card,search:title,search_one:card.title || card.name || title,
                            search_two:card.original_title || card.original_name || title,page:1});
                    });
                }
            }] : []
        };
    }
    function ukrainianPage(url,done,film) {
        // The catalogue is public HTML. Use its published Lampa bridge for browser CORS.
        readResponse('https://uakino.ofreshofresh.workers.dev/proxy?url='+encodeURIComponent(url),8000,
            function (response) { return response.responseText; },done,null,film,1572864);
    }
    function normalizedMediaTitle(value) {
        return String(value || '').toLowerCase().replace(/ё/g,'е')
            .replace(/[^a-z0-9а-яіїєґ\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g,' ').trim();
    }
    function ukrainianMediaUrl(value,base,ashdi) {
        try {
            var url = new URL(value,base);
            if (ashdi && /^https:\/\/(?:[a-z0-9-]+\.)*(?:ashdi\.vip|zetvideo\.net)\/[^\s<>"'\\]*\.m3u8(?:[?#][^\s<>"'\\]*)?$/i.test(url.href)) return url.href;
            if (/^https:\/\/s\d+\.hdvbua\.pro\/[^\s<>"'\\]*\.m3u8(?:[?#][^\s<>"'\\]*)?$/i.test(url.href)) return url.href;
        } catch (error) {}
        return '';
    }
    function ukrainianFullHD(url,valid,done,film,ashdi,embedded) {
        readResponse(url,6000,function (response) {
            var lines = response.responseText.trim().split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean);
            if (lines[0] !== '#EXTM3U') return [];
            var levels = [];
            lines.forEach(function (line,index) {
                // Standalone renditions must carry their own audio.
                if (!/^#EXT-X-STREAM-INF:/.test(line) || /(?:^|,)AUDIO=/.test(line)) return;
                var size = /\bRESOLUTION=(\d+)x(\d+)/.exec(line), next = lines[index+1];
                var tier = size && qualityTier(+size[1],+size[2]);
                var address = tier >= 1080 && next && next[0] !== '#' && ukrainianMediaUrl(next,response.responseURL || url,ashdi);
                if (address) levels.push({url:address,tier:tier});
            });
            return levels.sort(function (a,b) { return b.tier-a.tier; });
        },function (levels) {
            if (!valid()) return;
            var selected;
            anyAvailable(levels || [],function (level,next) {
                function accept(ok) {
                    if (ok) selected = level;
                    next(ok);
                }
                if (!embedded) { checkPlaylist(level.url,accept,valid,1,null,film); return; }
                // ASHDI serves segments to its own player. Inspect the published rendition without requesting its segments.
                readResponse(level.url,5000,function (response) {
                    return /^#EXTM3U\s/.test(response.responseText) && /^#EXTINF:/m.test(response.responseText);
                },accept,null,film,1048576);
            },function () { done(selected); },valid);
        },null,film);
    }
    function playAshdiEmbed(player,title,movie,season,episode,voice) {
        var url = new URL(player), origin = url.origin;
        url.searchParams.set('autoplay','1');
        url.searchParams.set('autonext','0');
        if (season != null) url.searchParams.set('season',season);
        if (episode != null) url.searchParams.set('episode',episode);
        if (voice) url.searchParams.set('transl',voice);
        var frame = document.createElement('iframe');
        frame.title = title;
        frame.setAttribute('allow','autoplay; fullscreen');
        frame.setAttribute('allowfullscreen','');
        frame.style.cssText = 'display:block;width:100%;height:72vh;border:0;background:#000';
        var timeline = playbackTimeline(movie,season,episode), duration = 0, position = 0, saved = 0;
        var started = false, seeked = false, ended = false;
        var timer;
        function command(api,value) { if (frame.contentWindow) frame.contentWindow.postMessage({api:api,set:value},origin); }
        function save(end) {
            if (ended || !timeline || !started || !duration || !position) return;
            ended = !!end;
            timeline.handler(end ? 100 : Math.min(99,Math.floor(position/duration*100)),Math.min(position,duration),duration);
            saved = position;
        }
        function receive(event) {
            if (event.source !== frame.contentWindow || event.origin !== origin) return;
            var data = event.data;
            if (typeof data === 'string') {
                if (data.length > 200000) return;
                try { data = JSON.parse(data); } catch (error) { return; }
            }
            if (!data || typeof data !== 'object') return;
            var name = String(data.event || data.action || '').toLowerCase(), answer = Number(data.answer);
            if (name === 'init' || name === 'ready') command('autonext',0);
            if (name === 'play' || name === 'playing' && data.answer === true) {
                started = true;
                if (!seeked && timeline && timeline.time > 0 && timeline.percent < 100) command('seek',timeline.time);
                seeked = true;
            }
            if (name === 'duration' && answer > 0 && answer <= 86400) duration = answer;
            if (name === 'time' && answer >= 0 && answer <= 86400) position = answer;
            if (name === 'end' || name === 'ended') save(true);
            else if (name === 'pause' || Math.abs(position-saved) >= 10) save(false);
            if (name === 'error') lampa.Noty.show('KlonUA не смог воспроизвести выбранное видео');
        }
        function stop() {
            window.clearTimeout(timer);
            window.removeEventListener('message',receive);
            if (position !== saved) save(false);
        }
        function poll() {
            if (!document.documentElement.contains(frame)) { stop(); return; }
            command('time'); command('duration'); command('playing');
            timer = window.setTimeout(poll,2000);
        }
        function close() {
            stop();
            lampa.Modal.close();
            lampa.Controller.toggle('content');
        }
        window.addEventListener('message',receive);
        lampa.Modal.open({title:title,html:window.$(frame),size:'full',mask:false,onBack:close,
            buttons:[{name:'Закрыть',onSelect:close}]});
        frame.src = url.href;
        timer = window.setTimeout(poll,2000);
    }
    function openExternalFrame(url,title) {
        var frame = document.createElement('iframe');
        frame.title = title;
        frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
        frame.setAttribute('allow','autoplay; fullscreen');
        frame.setAttribute('allowfullscreen','');
        frame.style.cssText = 'display:block;width:100%;height:72vh;border:0;background:#000';
        function close() {
            frame.removeAttribute('src');
            lampa.Modal.close();
            lampa.Controller.toggle('content');
        }
        lampa.Modal.open({title:title,html:window.$(frame),size:'full',mask:false,onBack:close,
            buttons:[{name:'Закрыть',onSelect:close}]});
        frame.src = url;
    }
    function exfsPage(movie) {
        var tmdb = movie.tmdb_id || ((!movie.source || movie.source === 'tmdb') && movie.id);
        var kp = movie.kinopoisk_id || movie.kp_id;
        if (!isSeries(movie) && (String(tmdb) === '969681' || String(kp) === '5494049'))
            return 'https://ex-fs.net/film/129090-chelovek-pauk-novyy-den-2026-bd-hd.html';
    }
    function exfsSource(movie,current,done) {
        var page = exfsPage(movie);
        if (!page) { done(null); return; }
        if (!lampa.Modal || !lampa.Modal.open) { done(null,'Эта версия Lampa не поддерживает встроенную страницу EX-FS.'); return; }
        done({quality:function () { return 0; },checkOnSelection:true,rows:[{title:'Открыть страницу EX-FS',
            subtitle:'Под видео выберите вкладку «Плеер 4K»',action:function () {
                if (current()) openExternalFrame(page,'EX-FS · '+cardTitle(movie));
            }}]});
    }
    function kinoBdSource(movie,current,done,scope) {
        var origin = 'https://kinobd.net', query = catalogQuery(movie);
        if (!lampa.Modal || !lampa.Modal.open) { done(null,'Эта версия Lampa не поддерживает встроенный плеер KinoBD.'); return; }
        var kp = /^[1-9]\d{0,9}$/.test(query.kinopoisk_id) ? String(query.kinopoisk_id) : '';
        var imdb = /^tt\d{7,12}$/.test(query.imdb_id) ? query.imdb_id : '';
        var titles = [query.title,query.original_title].filter(Boolean).map(normalizedMediaTitle);
        var searches = kp ? [['kp_id',kp],['title',query.title]] : [['title',query.title],['title',query.original_title]];
        function embed(value) {
            if (typeof value !== 'string' || value.length > 4096) return '';
            var src = /^\s*<iframe\b[^>]*\s+src\s*=\s*(["'])([^"']+)\1/i.exec(value);
            try {
                var url = new URL((src ? src[2] : value).replace(/&amp;/gi,'&'),origin);
                return url.origin === origin && (!window.location || window.location.origin !== origin) &&
                    !url.username && !url.password && url.pathname !== '/' && url.href;
            } catch (error) { return ''; }
        }
        function matched(row) {
            if (!row) return false;
            var rowKp = row.kinopoisk_id || row.kp_id;
            if (kp && rowKp && String(rowKp) !== kp || imdb && row.imdb_id && row.imdb_id !== imdb) return false;
            if (kp && String(rowKp) === kp || imdb && row.imdb_id === imdb) return true;
            return /^\d{4}$/.test(query.year) && String(row.year) === query.year &&
                [row.name_russian,row.name_original].some(function (name) { return name && titles.indexOf(normalizedMediaTitle(name)) >= 0; });
        }
        var seen = new Set(), matchedWithoutPlayer = false;
        function search() {
            var attempt = searches.shift();
            if (!attempt) {
                done(null,matchedWithoutPlayer ? 'KinoBD нашёл карточку, но не вернул встраиваемый плеер.' : 'KinoBD не нашёл точного совпадения.');
                return;
            }
            var value = String(attempt[1] || '').trim().slice(0,200);
            if (!value || seen.has(attempt[0]+':'+value)) { search(); return; }
            seen.add(attempt[0]+':'+value);
            var url = origin+'/api/player/search'+queryString({q:value,type:attempt[0],page:1});
            readResponse(url,6500,function (response) { return JSON.parse(response.responseText); },function (data,reason,status,detail) {
                if (!current()) return;
                if (!data || !Array.isArray(data.data)) {
                    done(null,'KinoBD не отдал каталог. '+z01Attempt(origin,null,status,detail || (!status && 'network'),false)+'.');
                    return;
                }
                var rows = data.data.filter(matched);
                var players = Array.from(new Set(rows.map(function (row) { return embed(row.iframe); }).filter(Boolean)));
                if (players.length === 1) {
                    done({quality:function () { return 0; },checkOnSelection:true,rows:[{title:'Открыть плеер KinoBD',
                        subtitle:isSeries(movie) ? 'Выбор серии и озвучки в плеере' : 'Выбор озвучки в плеере',
                        action:function () { if (current()) openExternalFrame(players[0],'KinoBD · '+query.title); }}]});
                    return;
                }
                if (players.length > 1) { done(null,'KinoBD вернул несколько совпадений для этой карточки.'); return; }
                matchedWithoutPlayer = matchedWithoutPlayer || rows.length > 0;
                search();
            },null,scope,524288);
        }
        search();
    }
    function ukrainianSource(key,movie,current,done,film) {
        var uaflix = key === 'uaflix', klon = key === 'klonua', ashdi = uaflix || klon;
        var series = isSeries(movie);
        if (klon && (!lampa.Modal || !lampa.Modal.open)) { done(null); return; }
        var template = document.createElement('template');
        if (!template.content) { done(null); return; }
        var origin = {uaflix:'https://uafix.net',klonua:'https://klonua.com',eneyida:'https://eneyida.tv'}[key];
        var sourceName = names[key], title = cardTitle(movie), peak = 0;
        var original = movie.original_title || movie.original_name || '';
        var year = String(movie.release_date || movie.first_air_date || '').slice(0,4);
        if (!title || !/^\d{4}$/.test(year)) { done(null); return; }
        function documentFor(html) {
            template.innerHTML = html || '';
            return template.content;
        }
        function voiceName(value) {
            var name = String(value || '').replace(/[<>]/g,'').trim();
            return name && !/мов[аи] жестів|субтитр|ориг[іи]нал|англ[іи]|\b(?:eng|english|original|subtitles)\b/i.test(name) ? name : '';
        }
        function record(tier) {
            peak = Math.max(peak,tier);
            qualityCache(movie,key,qualityLabel(peak)+' · украинская озвучка'+(series ? ' · по проверенной серии' : ''),film);
        }
        var request = 0;
        function verify(entry,valid,done) {
            if (entry.checked && entry.checked.until > Date.now()) { done(entry.checked); return; }
            ukrainianFullHD(entry.url,valid,function (file) {
                if (!valid()) return;
                if (file) { file.until = Date.now()+30000; entry.checked = file; }
                done(file);
            },film,ashdi,klon);
        }
        function play(entries,season,episode,transition) {
            var ticket = ++request, chosen;
            function valid() { return ticket === request && current() && (!transition || !transition.current || transition.current()); }
            anyAvailable(entries,function (entry,next) {
                verify(entry,valid,function (file) {
                    if (file) chosen = {file:file,voice:entry.voice,embedVoice:entry.embedVoice};
                    next(!!file);
                });
            },function (ok) {
                if (!ok) {
                    if (transition && transition.failed) transition.failed();
                    else lampa.Noty.show(sourceName+' не отдал Full HD с украинской озвучкой');
                    return;
                }
                record(chosen.file.tier);
                var caption = title+(episode ? ' · S'+season+' E'+episode : '')+' · '+chosen.voice;
                if (klon) {
                    playAshdiEmbed(found.player,withQuality(caption,chosen.file.tier),movie,season,episode,chosen.embedVoice);
                    return;
                }
                startWatching({title:withQuality(caption,chosen.file.tier),url:chosen.file.url,launch_player:'lampa'},movie,season,episode,transition);
            },valid);
        }
        function loadPlayer(url,voice) {
            ukrainianPage(url,function (html) {
                if (!current()) return;
                // PlayerJS publishes either an HLS URL or a JSON playlist as a string.
                var literal = /\bfile\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/.exec(html || '');
                if (!literal) { done(null); return; }
                var value;
                try { value = literal[1] == null ? literal[2].replace(/\\'/g,"'") : JSON.parse('"'+literal[1]+'"'); }
                catch (error) { done(null); return; }
                if (!series) {
                    var stream = ukrainianMediaUrl(value,undefined,ashdi);
                    var entries = stream && voice ? [{url:stream,voice:voice}] : [];
                    if (klon && !stream) {
                        var voices;
                        try { voices = JSON.parse(value); } catch (error) { done(null); return; }
                        if (Array.isArray(voices)) voices.forEach(function (item) {
                            var address = item && ukrainianMediaUrl(item.file,undefined,true);
                            var dub = item && voiceName(item.title);
                            if (!address || !dub || entries.some(function (entry) { return entry.url === address; })) return;
                            // Unnamed tracks carry their language in ASHDI's published file path.
                            var embedVoice = item.title;
                            if (/^не (?:визначено|вказано)$/i.test(dub)) {
                                if (!/(?:^|[._\/-])ukr(?:[._\/-]|$)/i.test(new URL(address).pathname)) return;
                                dub = 'Украинская озвучка';
                                embedVoice = '';
                            }
                            entries.push({url:address,voice:dub,embedVoice:embedVoice});
                        });
                    }
                    checkAll(entries,function (entry,next) {
                        verify(entry,current,function () { next(); });
                    },function () {
                        var rows = entries.filter(function (entry) { return entry.checked; }).map(function (entry) {
                            record(entry.checked.tier);
                            return {id:entry.url,title:entry.voice,tier:entry.checked.tier,subtitle:'Украинская озвучка',action:function () {
                                play([entry]);
                            }};
                        });
                        done(rows.length ? {rows:rows,quality:function () { return peak; }} : null);
                    });
                    return;
                }
                var playlist;
                try { playlist = JSON.parse(value); } catch (error) { done(null); return; }
                var episodes = new Map();
                function collect(list,season,track) {
                    if (!Array.isArray(list)) return;
                    list.forEach(function (node) {
                        if (!node || typeof node.title !== 'string') return;
                        var seasonName = /^(\d+)\s+сезон$/i.exec(node.title.trim()) || /^сезон\s+(\d+)$/i.exec(node.title.trim());
                        if (Array.isArray(node.folder)) {
                            var dub = seasonName ? track : voiceName(node.title) && node.title;
                            if (seasonName || dub) collect(node.folder,seasonName ? +seasonName[1] : season,dub);
                            return;
                        }
                        var episodeName = /^(\d+)\s+сер[іи][яії]/i.exec(node.title.trim()) || /^сер[іи][яії]\s+(\d+)/i.exec(node.title.trim());
                        var number = episodeName && +episodeName[1], media = ukrainianMediaUrl(node.file,undefined,ashdi);
                        if (!season || !number || !track || !media) return;
                        var key = season+':'+number;
                        var entry = episodes.get(key);
                        if (!entry) {
                            entry = {season:season,episode:number,files:[]};
                            episodes.set(key,entry);
                        }
                        if (!entry.files.some(function (file) { return file.url === media; }))
                            entry.files.push({url:media,voice:voiceName(track),embedVoice:track});
                    });
                }
                collect(playlist,0,voice);
                var entries = Array.from(episodes.values()).sort(function (a,b) { return a.season-b.season || a.episode-b.episode; });
                var rows = entries.map(function (entry) {
                    return {season:entry.season,episode:entry.episode,title:'Серия '+entry.episode,subtitle:'Украинская озвучка',
                        action:function (transition) { play(entry.files,entry.season,entry.episode,transition); }};
                });
                var result = {rows:rows,quality:function () { return peak; }};
                if (ashdi && rows.length) {
                    result.preview = function (valid,next) {
                        anyAvailable(entries[0].files.slice(0,3),function (entry,checked) {
                            verify(entry,valid,function (file) {
                                if (file) record(file.tier);
                                checked(!!file);
                            });
                        },next,valid);
                    };
                }
                done(rows.length ? result : null);
            },film);
        }
        var found;
        function match(url,next) {
            ukrainianPage(url,function (html) {
                if (!current()) return;
                var page = documentFor(html);
                if (klon) {
                    var heading = page.querySelector('.info-title__title-h1');
                    var subtitle = page.querySelector('.info-title__original-name');
                    var headingParts = heading && /^(.*?)\s*\((\d{4})\)\s*$/.exec(heading.textContent);
                    var sameTitle = subtitle && original ? normalizedMediaTitle(subtitle.textContent) === normalizedMediaTitle(original) :
                        headingParts && normalizedMediaTitle(headingParts[1]) === normalizedMediaTitle(title);
                    var playerPath = series ? 'serial' : 'vod';
                    var frame = page.querySelector('iframe[data-src^="https://ashdi.vip/'+playerPath+'/"]');
                    var address = frame && frame.getAttribute('data-src');
                    var playerUrl = new RegExp('^https://ashdi\\.vip/'+playerPath+'/\\d+/?$','i');
                    if (!headingParts || headingParts[2] !== year || !sameTitle || !playerUrl.test(address)) {
                        next(false); return;
                    }
                    found = {player:address};
                    next(true);
                    return;
                }
                if (uaflix) {
                    var date = page.querySelector('.year');
                    var embed = Array.from(page.querySelectorAll('iframe[src]')).map(function (frame) { return frame.getAttribute('src'); });
                    var meta = page.querySelector('meta[property="og:video:iframe"]');
                    var metaUrl = meta && /\bsrc=["']([^"']+)["']/.exec(meta.getAttribute('content') || '');
                    if (metaUrl) embed.push(metaUrl[1]);
                    var player = embed.find(function (address) {
                        return /^https:\/\/(?:ashdi\.vip\/(?:serial|vod)|zetvideo\.net\/vod)\/\d+\/?$/i.test(address);
                    });
                    if (!date || date.textContent.trim() !== year || !player) { next(false); return; }
                    found = {player:player,voice:series ? '' : 'Украинская озвучка'};
                    next(true);
                    return;
                }
                var info = page.querySelector('#full_info');
                var heading = page.querySelector('#full_header-title h1');
                var subtitle = page.querySelector('.full_header-subtitle');
                var date = info && info.querySelector('a[href*="/xfsearch/year/"]');
                var serial = info && info.querySelector('a[href$="/series/"],a[href$="/cartoon-series/"]');
                var sameTitle = subtitle && original ? normalizedMediaTitle(subtitle.textContent) === normalizedMediaTitle(original) :
                    heading && normalizedMediaTitle(heading.textContent) === normalizedMediaTitle(title);
                if (!sameTitle || !date || date.textContent.trim() !== year || !!serial !== series) { next(false); return; }
                var players = Array.from(page.querySelectorAll('#tabs_box iframe[src]'));
                var player = players.map(function (frame) { return frame.getAttribute('src'); }).find(function (src) {
                    return /^https:\/\/hdvbua\.pro\/(?:vid\/\d+|embd\/\d+|embed\/\d+\/[a-z\d]+)(?:\?[^\s<>"'\\]*)?$/i.test(src) &&
                        !new URL(src).searchParams.has('tr');
                });
                if (!player) { next(false); return; }
                var label = Array.from(info.querySelectorAll('li')).map(function (row) { return row.textContent.trim(); })
                    .find(function (text) { return /^Звук\s*:/i.test(text); });
                var voices = String(label || '').replace(/^Звук\s*:\s*/i,'').split(',').map(voiceName);
                found = {player:player,voice:voices.length === 1 ? voices[0] : ''};
                next(true);
            },film);
        }
        var queries = Array.from(new Set([original,title].filter(Boolean)));
        var seen = new Set();
        anyAvailable(queries,function (term,next) {
            ukrainianPage(origin+'/index.php?do=search&subaction=search&story='+encodeURIComponent(term),function (html) {
                if (!current()) return;
                var selector = klon ? 'a[href*="/'+(series ? 'serialy' : 'filmy')+'/"]' :
                    uaflix ? 'a.sres-wrap[href]' : 'a[id="short_img"][href]';
                var links = Array.from(documentFor(html).querySelectorAll(selector)).map(function (link) {
                    var href = link.getAttribute('href');
                    if (uaflix) {
                        var heading = link.querySelector('h2');
                        var names = [title,original].filter(Boolean).map(normalizedMediaTitle);
                        if (!heading || !heading.textContent.split(/\s+\/\s+/).some(function (name) {
                            return names.indexOf(normalizedMediaTitle(name)) >= 0;
                        })) return '';
                    }
                    if (href && href[0] === '/' && href[1] !== '/') return origin+href;
                    return href;
                }).filter(function (href) {
                    var correctPath = klon ? (series ? /^https:\/\/klonua\.com\/serialy\/\d+-[\w.%\-]+\.html$/i :
                        /^https:\/\/klonua\.com\/filmy\/\d+-[\w.%\-]+\.html$/i) :
                        uaflix ? (series ? /^https:\/\/uafix\.net\/serials\/[\w%\-/]+\/$/i : /^https:\/\/uafix\.net\/films\/[\w%\-/]+\/$/i) :
                        /^https:\/\/eneyida\.tv\/\d+-[\w.%\-]+\.html$/i;
                    if (!correctPath.test(href) || seen.has(href)) return false;
                    seen.add(href);
                    return true;
                }).slice(0,5);
                anyAvailable(links,match,next,current);
            },film);
        },function (ok) {
            if (ok) loadPlayer(found.player,found.voice);
            else done(null);
        },current);
    }
    function aniLibertySource(movie,current,done,film) {
        var genres = [].concat(movie.genre_ids || [],movie.genres || []);
        if (movie.original_language !== 'ja' || !genres.some(function (genre) {
            return +(genre && genre.id || genre) === 16;
        })) { done(null); return; }
        var series = isSeries(movie), title = cardTitle(movie);
        var year = String(movie.release_date || movie.first_air_date || '').slice(0,4);
        var translated = /^[a-z0-9][a-z0-9 '’.!?+-]*:\s*([а-яё].*)$/i.exec(title);
        var names = Array.from(new Set([translated && translated[1],title,movie.original_title || movie.original_name].filter(Boolean)));
        if (!names.length || !/^\d{4}$/.test(year)) { done(null); return; }
        var api = 'https://aniliberty.top/api/v1/', release;
        function read(path,accept) {
            readResponse(api+path,5000,function (response) { return JSON.parse(response.responseText); },function (data) {
                if (current()) accept(data);
            },null,film,1048576);
        }
        var titles = names.map(normalizedMediaTitle);
        function matches(item) {
            if (!item || !/^[1-9]\d{0,8}$/.test(item.id) || String(item.year) !== year || !item.name || !item.type) return false;
            if (series ? !/^(TV|ONA|OVA)$/.test(item.type.value) : item.type.value !== 'MOVIE') return false;
            return [item.name.main,item.name.english,item.name.alternative].some(function (name) {
                return name && titles.indexOf(normalizedMediaTitle(name)) >= 0;
            });
        }
        function mediaUrl(url) {
            return typeof url === 'string' &&
                /^https:\/\/(?:[a-z0-9-]+\.)*(?:libria\.fun|aniliberty\.top|anilibria\.top)\/[a-z0-9_./%-]+\.m3u8(?:\?[^\s<>"'\\#]*)?$/i.test(url);
        }
        anyAvailable(names,function (name,next) {
            read('app/search/releases?query='+encodeURIComponent(name),function (result) {
                var hits = Array.isArray(result) ? result.filter(matches) : [];
                if (hits.length === 1) release = hits[0];
                next(!!release);
            });
        },function (ok) {
            if (!ok) { done(null); return; }
            read('anime/releases/'+release.id,function (data) {
                if (!matches(data) || String(data.id) !== String(release.id) || !Array.isArray(data.episodes)) { done(null); return; }
                var entries = data.episodes.filter(function (episode) {
                    return episode && /^[1-9]\d{0,3}$/.test(episode.ordinal) && mediaUrl(episode.hls_1080);
                }).sort(function (a,b) { return +a.ordinal-b.ordinal; });
                if (!entries.length || !series && entries.length !== 1) { done(null); return; }
                checkPlaylist(entries[0].hls_1080,function (available) {
                    if (!available) { done(null); return; }
                    var rows = entries.map(function (entry) {
                        var number = +entry.ordinal;
                        var caption = series ? 'Серия '+number : 'Русская озвучка';
                        return {id:entry.hls_1080,season:series ? 1 : undefined,episode:series ? number : undefined,
                            title:caption,subtitle:'1080p · русская озвучка',tier:1080,action:function (transition) {
                                if (!current()) return;
                                startWatching({title:title+' · '+caption,url:entry.hls_1080,launch_player:'lampa'},
                                    movie,series ? 1 : undefined,series ? number : undefined,transition);
                            }};
                    });
                    done({rows:rows,quality:function () { return 1080; }});
                },current,0,null,film);
            });
        },current);
    }
    function availableSource(key,movie,label,current,done,quick,screenOpen,film,previewOnly,routeCard) {
        if (key === 'z01') { done(z01Source(movie,current)); return; }
        if (key === 'exfs') { exfsSource(movie,current,done); return; }
        if (key === 'kinobd') { kinoBdSource(movie,current,done,routeCard || film); return; }
        if (key === 'hdhub') { hdHubSource(movie,current,done,film); return; }
        if (key === 'eneyida' || key === 'uaflix' || key === 'klonua') { ukrainianSource(key,movie,current,done,film); return; }
        if (key === 'aniliberty') { aniLibertySource(movie,current,done,film); return; }
        if (key === 'archive') {
            var sample = archiveSample(movie);
            if (sample) archiveSource(movie,sample,current,function (result) {
                if (result) done(result); else searchArchive(movie,current,done,film);
            });
            else searchArchive(movie,current,done,film);
            return;
        }
        if (key !== 'collaps') {
            onlineSource(key,movie,function (found,reason,notice) {
                done(found && (found.seasons || found.rows && found.rows.length) ? found : null,found && found.notice || reason,notice);
            },current,null,label,true,quick,screenOpen,film,false,routeCard,!previewOnly);
            return;
        }
        resolveMovieIds(movie,function (ids) {
            if (!current()) return;
            collapsSource(movie,ids,done,current,film,previewOnly);
        });
    }

    function MovieScreen(options) {
        var self = this, $ = window.$, movie = options.movie || {};
        var film = isSeries(movie) ? null : {
            requests:new Set(),catalog:new Map(),catalogPending:new Map(),hubCatalog:new Map(),hubPending:new Map(),
            quality:Object.create(null),voiceTiers:new Map(),checkedMedia:new Map(),checkingMedia:new Map(),qualityChanged:refreshFilmQuality
        };
        var webRoutes = window.location && /^https?:\/\//i.test(window.location.origin || '');
        var routeCard = (webRoutes || window.location && (window.location.href || window.location.origin === 'null')) && {
            web:webRoutes,requests:new Set(),catalog:new Map(),catalogPending:new Map(),hosts:Object.create(null),
            checkedMedia:new Map(),checkingMedia:new Map(),manifests:new Map()
        };
        var title = cardTitle(movie), original = movie.original_title || movie.original_name || '';
        var year = String(movie.release_date || movie.first_air_date || '').slice(0, 4);
        var query = title, alive = true, last;
        var savedSource = lampa.Storage.get('open4k_default_source', '');
        var pref = savedSource || 'cdnvideohub';
        var exfs = exfsPage(movie);
        var sources = exfs ? Object.assign({exfs:'EX-FS (тест)'},names) : names;
        var trials = exfs ? trialSources.concat('exfs') : trialSources;
        var order = ['cdnvideohub','collaps','lordfilm','hdvb','veoveo','hdhub','eneyida','uaflix','klonua','aniliberty','z01'].concat(trials);
        if (!isSeries(movie) || archiveSample(movie)) order.push('archive');
        if (!Object.prototype.hasOwnProperty.call(names,pref)) {
            pref = 'cdnvideohub';
            lampa.Storage.set('open4k_default_source',pref);
        }
        var source = pref;
        var root = $('<div class="o4-view"></div>');
        var side = $('<aside class="o4-info"></aside>').appendTo(root);
        var main = $('<section class="o4-main"></section>').appendTo(root);
        var tools = $('<div class="o4-tools"></div>').appendTo(main);
        var historyLabel = tag(main,'o4-history','');
        var list = $('<div class="o4-list"></div>').appendTo(main);
        var knownEpisodes = new Map(), progressRows = [], shownRows = [];
        var history, continueVisible = false, historyFilename = timelineFilename();
        var seasonInfo = Object.create(null), loadingInfo = Object.create(null);

        function picture(path, size) {
            if (!path || !lampa.Api || !lampa.Api.img) return '';
            return lampa.Api.img(path, size);
        }
        function tag(parent, cls, value) {
            return $('<div></div>').addClass(cls).text(value).appendTo(parent);
        }
        function centerRow(row) {
            var box = list[0], maxScroll = box.scrollHeight-box.clientHeight;
            if (!box.clientHeight || maxScroll <= 0 || row.parentNode !== box || list.children('.o4-row').length < 2) return;
            var top = box.getBoundingClientRect().top+box.clientTop;
            var target = box.scrollTop+row.getBoundingClientRect().top-top+(row.offsetHeight-box.clientHeight)/2;
            box.scrollTop = Math.max(0,Math.min(maxScroll,target));
        }
        function stepRow(delta) {
            if (!last || last.parentNode !== list[0] || !$(last).hasClass('o4-row')) return false;
            var sibling = delta < 0 ? last.previousElementSibling : last.nextElementSibling;
            if (sibling && $(sibling).hasClass('o4-row')) lampa.Controller.collectionFocus(sibling,root);
            else if (delta < 0) lampa.Controller.collectionFocus(sourceButton[0],root);
            return true;
        }
        function control(parent, cls, label, action) {
            return tag(parent, 'selector ' + cls, label).on('hover:enter', action)
                .on('hover:focus', function () {
                    last = this;
                    list.toggleClass('o4-row-focused',parent === list);
                    if (parent === list) centerRow(this);
                    else list[0].scrollTop = 0;
                });
        }
        function focus() {
            if (!alive || lampa.Activity.active().activity !== self.activity || lampa.Player.opened && lampa.Player.opened()) return;
            refreshHistory();
            var target = last && $.contains(root[0],last) ? last :
                continueVisible && continueButton[0] || list.children('.o4-row')[0] || sourceButton[0];
            lampa.Controller.collectionSet(root);
            lampa.Controller.collectionFocus(target,root);
        }
        function drawer(label, choices, pick,closed,onFocus) {
            lampa.Select.show({title:label, items:choices,onFocus:onFocus,onSelect:function (row) {
                if (closed) closed();
                lampa.Controller.toggle('content'); pick(row);
            }, onBack:function () { if (closed) closed(); lampa.Controller.toggle('content'); }});
        }
        var sourceLabels = Object.create(null), sourceAvailability = Object.create(null);
        var qualityWarm, sourceMenuOpen = false, menuFocus, userSelectedSource = false;
        function qualityStatus(key) {
            var found = verified[key], tier = found && found.quality();
            if (key === 'z01') return 'Открывает каталог Z01';
            if (key === 'exfs') return 'Выбор плеера и озвучки на странице EX-FS';
            if (trials.indexOf(key) >= 0 && !checked[key] && !(source === key && inFlight)) return 'Пробный источник · открыть для проверки';
            var cached = qualityCache(movie,key,undefined,film);
            if (cached) return cached;
            if (checked[key] === 'temporary') return 'Источник временно не отвечает · повторить';
            if (cached === 0 && !found && !(source === key && inFlight)) return 'Видео недоступно · проверить ещё раз';
            if (tier) return qualityLabel(tier)+(isSeries(movie) ? ' · по проверенной серии' : '');
            if (!found) return checked[key] ? 'Видео недоступно · проверить ещё раз' : key === source && inFlight ? 'Проверяем доступность видео…' : 'Проверить источник';
            if (found.probeQuality && !found.probeDone) return 'Проверяем качество…';
            return 'Качество не определено';
        }
        function refreshSourceLabel(key) {
            if (sourceLabels[key]) sourceLabels[key].text(qualityStatus(key));
            if (key === source && displayed && verified[key])
                sourceButton.text('Источник · '+withQuality(sources[key],verified[key].quality()));
        }
        function refreshFilmQuality(key,tier) {
            if (tier) qualityCache(movie,key,qualityLabel(tier),film);
            refreshSourceLabel(key);
            if (key === source) progressRows.forEach(function (entry) {
                entry.detail.text(entry.row.subtitle);
            });
        }
        function warmSourceQualities(retry) {
            if (qualityWarm && !qualityWarm.closed) return;
            var scope = qualityWarm = film ? {
                requests:new Set(),previewOnly:true,quality:film.quality,voiceTiers:film.voiceTiers,
                catalog:film.catalog,catalogPending:film.catalogPending,hubCatalog:film.hubCatalog,hubPending:film.hubPending,
                checkedMedia:film.checkedMedia,checkingMedia:film.checkingMedia
            } : {requests:new Set()};
            var priority = film ? ['lordfilm','hdhub','cdnvideohub'] : ['lordfilm','cdnvideohub','hdhub'];
            priority = priority.concat(['uaflix','klonua','aniliberty','hdvb','collaps','veoveo','eneyida']);
            if (archiveSample(movie)) priority.push('archive');
            var keys = priority.filter(function (key) {
                return sourceAvailability[key] !== true && (retry || sourceAvailability[key] === undefined);
            });
            function valid() { return alive && !scope.closed; }
            scope.timer = window.setTimeout(function () {
                if (!valid()) return;
                checkAll(keys,function (key,next) {
                    if (!valid()) return;
                    if (sourceAvailability[key] === true || !retry && sourceAvailability[key] === false ||
                        lampa.Player.opened && lampa.Player.opened()) {
                        next(); return;
                    }
                    var completed = false, found;
                    function current() { return valid() && !completed; }
                    var deadline = window.setTimeout(function () { complete(false); },18000);
                    function complete(sample) {
                        if (!current()) return;
                        completed = true;
                        window.clearTimeout(deadline);
                        var usable = Array.isArray(sample) ? sample.length > 0 : sample === true;
                        if (usable && found.quality() && (key !== 'hdhub' || !qualityCache(movie,key,undefined,film))) {
                            var measured = found.quality();
                            var label = qualityCache(movie,key,undefined,film);
                            var shown = /^4K/.test(label) ? 2160 : parseInt(label,10) || 0;
                            if (measured >= shown)
                                qualityCache(movie,key,qualityLabel(measured)+(film ? '' : ' · по проверенной серии'),film);
                        }
                        updateSourceAvailability(key,usable);
                        refreshSourceLabel(key);
                        next();
                    }
                    function inspect(result) {
                        if (!current()) return;
                        found = result;
                        if (found && found.preview) found.preview(current,complete);
                        else complete(!!found);
                    }
                    if (verified[key]) inspect(verified[key]);
                    else availableSource(key,movie,sources[key],current,inspect,true,current,film ? scope : null,true,routeCard);
                },function () { closeRequests(scope); updateSourceMenu(); });
            },250);
        }
        function updateSourceAvailability(key,usable) {
            var previous = sourceAvailability[key];
            if (previous === usable) return;
            sourceAvailability[key] = usable;
            if (previous || usable) updateSourceMenu();
            if (!userSelectedSource && source !== key && usable && checked[preferred] && !verified[preferred] && !inFlight)
                switchSource(key);
        }
        function updateSourceMenu() {
            if (!sourceMenuOpen || !alive || !lampa.Select.hide || !lampa.Select.opened || !lampa.Select.opened() ||
                (lampa.Controller.enabled() || {}).name !== 'select') return;
            lampa.Select.hide();
            drawSourceMenu();
        }
        function switchSource(key) {
            var previous = verified[source];
            if (source !== key && previous && previous.cancelPlayback) previous.cancelPlayback();
            if (verified[key] && key !== 'z01') {
                var switching = source !== key;
                if (film && switching) {
                    closeRequests(film.playback);
                    closeRequests(film.voiceProbe);
                }
                preferred = key;
                ++checkRevision;
                inFlight = false;
                displaySource(key);
                if (switching && !verified[key].probeDone) enrichSource(key,verified[key]);
                return;
            }
            if (source === key && inFlight) return;
            if (film) closeRequests(film.playback);
            preferred = key;
            source = key; displayed = false;
            ++seasonRevision; seasonButton.hide();
            sourceButton.text('Источник · '+sources[key]);
            showLoading();
            startCheck(key);
        }
        function drawSourceMenu() {
            sourceLabels = Object.create(null);
            var choices = order.map(function (key) {
                var trial = trials.indexOf(key) >= 0;
                return {title:sources[key],subtitle:qualityStatus(key),key:key,hide:!trial && sourceAvailability[key] !== true,
                    selected:key === (menuFocus || source),
                    onDraw:function (item) { sourceLabels[key] = item.find('.selectbox-item__subtitle'); refreshSourceLabel(key); }};
            });
            if (routeCard && sourceAvailability.lordfilm !== true)
                choices.push({title:'Проверить LordFilm',subtitle:'Диагностика подключения',key:'lordfilm'});
            if (qualityWarm && !qualityWarm.closed) choices.push({title:'Проверяем источники…',noenter:true,separator:true});
            else {
                if (!choices.some(function (row) { return !row.hide; }))
                    choices.push({title:'Доступных источников пока нет',noenter:true,separator:true});
                choices.push({title:'Повторить поиск источников',retry:true});
            }
            drawer('Источник',choices,function (row) {
                if (row.retry) {
                    if (!verified[source]) switchSource(source);
                    warmSourceQualities(true);
                    chooseSource();
                    return;
                }
                userSelectedSource = true;
                switchSource(row.key);
            },function () {
                sourceMenuOpen = false;
                sourceLabels = Object.create(null);
            },function (row) { if (row.key) menuFocus = row.key; });
        }
        function chooseSource() {
            sourceMenuOpen = true;
            menuFocus = null;
            drawSourceMenu();
        }
        var sourceButton = control(tools,'o4-chip','',chooseSource);
        var seasons = [], selectedSeason, seasonRevision = 0;
        function chooseSeason() {
            drawer('Сезон',seasons.map(function (s) { return {title:s.label,season:s,selected:s === selectedSeason}; }),
                function (row) { showSeason(row.season); });
        }
        var seasonButton = control(tools,'o4-chip','Сезон',chooseSeason).hide();
        function rightFromList() {
            if (!last || !$.contains(list[0],last) || !$(last).hasClass('o4-row')) return false;
            if (!seasons.length) chooseSource();
            else drawer('Выбор',[
                {title:'Источник',subtitle:sources[source],action:chooseSource},
                {title:'Сезон',subtitle:selectedSeason && selectedSeason.label,action:chooseSeason}
            ],function (row) { row.action(); });
            return true;
        }
        function showSeason(season,loaded) {
            var found = verified[source];
            if (found && found.cancelPlayback) found.cancelPlayback();
            var ticket = ++seasonRevision;
            selectedSeason = season;
            shownRows = []; progressRows = [];
            seasonButton.text(season.label).show();
            list.empty(); tag(list,'o4-empty','Загрузка серий…');
            function stillHere() { return alive && ticket === seasonRevision; }
            season.load(function (rows,notice) {
                if (!stillHere()) return;
                if (rows.length && /^(lordfilm|cdnvideohub)$/.test(source)) updateSourceAvailability(source,true);
                draw(rows,notice);
                if (loaded) loaded(rows);
            },stillHere);
        }
        var episodeLaunch = 0;
        function playEpisode(rows,row) {
            if (source === 'klonua') { row.action(); return; }
            rows = rows.filter(function (item) { return item.season === row.season; });
            if (!trialZ01Source(source) && !/^(lordfilm|cdnvideohub|hdvb|veoveo)$/.test(source)) { playSeason(rows,row); return; }
            var ticket = ++episodeLaunch, revision = seasonRevision, key = source;
            function current() { return alive && ticket === episodeLaunch && revision === seasonRevision && source === key; }
            playSeason(rows,row,current);
        }
        var queryButton = control(tools, 'o4-chip', '', function () {
            var choices = [{ title:'Указать название', edit:true }];
            if (lampa.Search) choices.push({ title:'Глобальный поиск', global:true });
            [title,original].forEach(function (value) {
                if (value && !choices.some(function (row) { return row.value === value; })) choices.push({title:value,value:value,selected:value === query});
            });
            function apply(value) {
                value = String(value || '').trim();
                if (!value) return;
                if (value !== title && lampa.Search) {
                    lampa.Search.open({input:value}); return;
                }
                query = value; if (verified[source]) displaySource(source);
            }
            drawer('Уточнить поиск', choices, function (row) {
                if (row.global) lampa.Search.open({input:query});
                else if (row.edit) lampa.Input.edit({title:'Название',value:query,free:true}, apply);
                else apply(row.value);
            });
        });
        var continueButton = control(tools,'o4-chip o4-continue','',continueWatching).hide();
        var poster = picture(movie.poster_path,'w342');
        var still = picture(movie.backdrop_path,'w500') || poster;
        if (poster) $('<img class="o4-poster" alt="">').attr('src',poster).appendTo(side);
        var minutes = Number(movie.runtime) || Number((movie.episode_run_time || [])[0]);
        var meta = tag(side,'o4-meta','');
        function renderMovieMeta() {
            meta.text([year,(movie.production_countries || []).map(function (c) { return c.name; }).join(', '),
                Number(movie.vote_average) > 0 ? '★ ' + Number(movie.vote_average).toFixed(1) : '',
                minutes > 0 ? minutes+' мин'+(isSeries(movie) ? ' на серию' : '') : ''].filter(Boolean).join(' · '));
        }
        renderMovieMeta();
        tag(side,'o4-name',title);
        tag(side,'o4-genres',(movie.genres || []).map(function (g) { return g.name; }).filter(Boolean).join(' · '));
        tag(side,'o4-summary',movie.overview || '');
        function episodeLabel(entry) { return 'Сезон '+entry.season+' · Серия '+entry.episode; }
        function rememberEpisode(season,episode) {
            knownEpisodes.set(episodeKey(season,episode),{season:season,episode:episode});
        }
        function followingSeason(number) {
            return seasons.filter(function (season) { return +season.number > number; })
                .sort(function (a,b) { return a.number-b.number; })[0];
        }
        function upcomingEpisode(latest,rows) {
            return rows.filter(function (row) { return +row.season === latest.season && +row.episode > latest.episode; })
                .sort(function (a,b) { return a.episode-b.episode; })[0];
        }
        function seasonHasMoreEpisodes(latest) {
            var season = Array.isArray(movie.seasons) && movie.seasons.find(function (item) {
                return item && +item.season_number === latest.season;
            });
            return season && +season.episode_count > latest.episode;
        }
        function refreshHistory() {
            if (!alive) return;
            history = watchHistory(movie,knownEpisodes);
            var latest = history.latest, heading = 'Нет истории просмотра', label = '';
            if (latest) {
                var road = latest.road, complete = road.percent >= 100;
                var seconds = Math.floor(road.time || 0);
                var clock = Math.floor(seconds/60)+':'+('0'+seconds%60).slice(-2);
                var position = seconds > 0 ? clock : road.percent+'%';
                var episode = latest.episode != null ? episodeLabel(latest)+' · ' : '';
                heading = episode+(complete ? 'Просмотрено' : 'Остановились на '+position);
                if (episode && !complete) label = 'Продолжить · '+episode+position;
                if (episode && complete) {
                    var next = upcomingEpisode(latest,shownRows);
                    if (next || seasonHasMoreEpisodes(latest) || !selectedSeason ||
                        +selectedSeason.number !== latest.season || followingSeason(latest.season)) {
                        label = next ? 'Следующая серия · '+episodeLabel(next) : 'Следующая серия';
                    }
                }
            } else if (history.ambiguous) {
                heading = 'Есть просмотренные серии · выберите серию';
            }
            historyLabel.text(heading).toggle(!label || latest.road.percent >= 100);
            continueVisible = !!label;
            continueButton.text(label).toggle(continueVisible);
            if (!continueVisible && last === continueButton[0]) {
                last = sourceButton[0];
                if (lampa.Activity.active().activity === self.activity &&
                    (lampa.Controller.enabled() || {}).name === 'content' && (!lampa.Player.opened || !lampa.Player.opened())) {
                    lampa.Controller.collectionFocus(last,root);
                }
            }
            progressRows.forEach(function (entry) {
                var row = entry.row;
                var record = history.records.get(episodeKey(row.season,row.episode));
                var road = timelineFor(movie,row.season,row.episode,record && record.road);
                entry.progress.empty();
                if (!road) return;
                lampa.Timeline.render(road).css({position:'relative',margin:'.45em 0',width:'100%'}).appendTo(entry.progress);
                if (lampa.Timeline.details) lampa.Timeline.details(road,'Просмотрено · ').appendTo(entry.progress);
            });
        }
        function continueWatching() {
            refreshHistory();
            if (!continueVisible) return;
            var latest = history.latest, complete = latest.road.percent >= 100, filename = timelineFilename();
            var season = seasons.find(function (item) { return +item.number === latest.season; });
            function stillCurrent() {
                var current = history.latest;
                return filename === timelineFilename() && current && current.season === latest.season &&
                    current.episode === latest.episode && (current.road.percent >= 100) === complete;
            }
            function unavailable() {
                lampa.Noty.show('У этого источника нет нужной серии. Выберите другой источник.');
                chooseSource();
            }
            function play(rows,row) {
                if (row) playEpisode(rows,row);
                else unavailable();
            }
            if (!season) { unavailable(); return; }
            function openEpisode(rows) {
                if (!stillCurrent()) return;
                if (!complete) {
                    play(rows,rows.find(function (row) { return +row.episode === latest.episode; }));
                    return;
                }
                var next = upcomingEpisode(latest,rows);
                if (seasonHasMoreEpisodes(latest) && (!next || +next.episode !== latest.episode+1)) {
                    unavailable();
                    return;
                }
                if (next) { play(rows,next); return; }
                var nextSeason = followingSeason(latest.season);
                if (!nextSeason) { lampa.Noty.show('Следующая серия пока недоступна'); return; }
                showSeason(nextSeason,function (nextRows) {
                    if (!stillCurrent()) return;
                    play(nextRows,nextRows.slice().sort(function (a,b) { return a.episode-b.episode; })[0]);
                });
            }
            if (selectedSeason === season && shownRows.length) openEpisode(shownRows);
            else showSeason(season,openEpisode);
        }
        function accountChanged(event) {
            if (event.name !== 'account' && event.name !== 'account_use') return;
            var filename = timelineFilename();
            if (filename === historyFilename) return;
            historyFilename = filename;
            if (lampa.Timeline && lampa.Timeline.filename && lampa.Timeline.read) lampa.Timeline.read();
            else refreshHistory();
        }
        function paintEpisode(item,row) {
            var ep = (seasonInfo[row.season] || {})[row.episode] || {};
            item.find('.o4-label').text(ep.name || row.title);
            var description = ep.overview || row.overview || '';
            item.find('.o4-episode-summary').text(description).toggle(!!description);
            var path = ep.still_path || row.still || '';
            var url = /^https:\/\//i.test(path) ? path : /^\/[\w./%-]+$/.test(path) ? picture(path,'w500') : '';
            var img = item.find('.o4-frame img');
            url = url || still;
            if (url && img.attr('src') !== url) img.show().attr('src',url);
        }
        function loadEpisodeInfo(number) {
            if (seasonInfo[number] || loadingInfo[number]) return;
            function receive(season) {
                if (!alive || !season || !Array.isArray(season.episodes) || !season.episodes.length) return;
                var entries = seasonInfo[number] || Object.create(null);
                season.episodes.forEach(function (ep) {
                    if (!ep || ep.episode_number == null || (ep.season_number != null && +ep.season_number !== number)) return;
                    var entry = entries[ep.episode_number] || (entries[ep.episode_number] = {});
                    ['name','overview','still_path'].forEach(function (key) {
                        if (typeof ep[key] === 'string' && ep[key].trim()) entry[key] = ep[key].trim();
                    });
                });
                seasonInfo[number] = entries;
                list.find('.o4-episode').each(function () {
                    var item = $(this), row = item.data('o4-episode');
                    if (row.season === number) paintEpisode(item,row);
                });
                if (last && last.parentNode === list[0] && list.hasClass('o4-row-focused')) centerRow(last);
            }
            var embedded = Array.isArray(movie.seasons) && movie.seasons.find(function (season) { return season && +season.season_number === number; });
            receive(embedded);
            if (!movie.id || !lampa.Api || typeof lampa.Api.seasons !== 'function') return;
            loadingInfo[number] = true;
            try {
                lampa.Api.seasons(movie,[number],function (data) {
                    delete loadingInfo[number];
                    receive(data && data[number]);
                });
            } catch (error) { delete loadingInfo[number]; }
        }
        function draw(rows,notice) {
            var openingList = !list.children('.o4-row').length;
            var selectedUrl = last && $.contains(list[0],last) ? $(last).data('o4-url') : null;
            var previousIndex = selectedUrl != null ? list.children('.o4-row').index(last) : -1;
            list.empty();
            shownRows = rows;
            progressRows = [];
            var visibleSeasons = new Set();
            rows.forEach(function (row) {
                var item = control(list,'o4-row','',function () {
                    if (row.episode != null) playEpisode(rows,row);
                    else row.action();
                });
                var episode = row.episode != null, id = episode ? episodeKey(row.season,row.episode) : row.id;
                if (id) {
                    item.data('o4-url',id);
                    if (id === selectedUrl) last = item[0];
                }
                if (episode) {
                    rememberEpisode(row.season,row.episode);
                    item.addClass('o4-episode').data('o4-episode',row);
                    var frame = $('<div class="o4-frame"></div>').appendTo(item);
                    $('<img alt="" loading="lazy">').on('error',function () {
                        if (still && $(this).attr('src') !== still) $(this).attr('src',still);
                        else $(this).hide();
                    }).appendTo(frame);
                    tag(frame,'o4-episode-number','S'+row.season+' · E'+row.episode);
                    visibleSeasons.add(row.season);
                } else if (still) $('<img alt="">').attr('src',still).appendTo(item);
                var copy = $('<div class="o4-copy"></div>').appendTo(item);
                tag(copy,'o4-label',row.title);
                if (episode) {
                    tag(copy,'o4-episode-summary','');
                    paintEpisode(item,row);
                }
                progressRows.push({row:row,progress:tag(copy,'o4-progress',''),detail:tag(copy,'o4-detail',row.subtitle)});
            });
            visibleSeasons.forEach(loadEpisodeInfo);
            if (!rows.length) {
                tag(list,'o4-empty',notice || 'У источника нет доступного видео для этой карточки.');
            }
            refreshHistory();
            if (openingList && visibleSeasons.size) {
                var latest = history.latest;
                var watchedIndex = latest ? rows.findIndex(function (row) {
                    return row.episode != null && +row.season === latest.season && +row.episode === latest.episode;
                }) : -1;
                last = list.children('.o4-row')[Math.max(0,watchedIndex)];
            } else if (openingList && rows.length && last !== continueButton[0]) {
                last = !last && continueVisible ? continueButton[0] : list.children('.o4-row')[0];
            } else if (previousIndex >= 0 && rows.length && last.parentNode !== list[0]) {
                last = list.children('.o4-row')[Math.min(previousIndex,rows.length-1)];
            }
            if ((lampa.Controller.enabled() || {}).name === 'content') focus();
        }
        function rowsFor(found) {
            if (!found) return [];
            if (!found.media) {
                var visible = found.rows;
                if (!isSeries(movie) && !found.checkOnSelection) visible = visible.filter(function (row) { return typeof row.tier === 'number'; })
                    .sort(function (a,b) { return b.tier-a.tier; });
                return visible;
            }
            var media = found.media;
            if (!media.url) return collapsRows(movie, media, function () { draw(rowsFor(found)); });
            var voices = media.audio && media.audio.names || [];
            return (voices.length ? voices : ['Воспроизвести']).map(function (name,index) {
                return {id:'collaps-'+index,title:String(name),subtitle:withQuality(media.dash ? 'DASH / HLS' : 'HLS',media.maxQuality),
                    action:function () { choosePlayback(title,media,media.url,index,movie); }};
            });
        }
        var inFlight = false, checkRevision = 0, verified = Object.create(null), checked = Object.create(null);
        var preferred = source, displayed = false;
        function showLoading() {
            list.empty();
            tag(list,'o4-film-loading',film ? 'Загружаем варианты просмотра…' : 'Проверяем доступность видео…').attr('role','status');
        }
        function displaySource(key) {
            source = key;
            displayed = true;
            ++seasonRevision; seasons = []; selectedSeason = null; shownRows = []; progressRows = []; seasonButton.hide();
            sourceButton.text('Источник · ' + withQuality(sources[key],verified[key].quality()));
            queryButton.text('Поиск · ' + query);
            list.empty(); tag(list,'o4-empty','Поиск видео…');
            function done(found) {
                seasons = found && found.seasons || [];
                if (!seasons.length && found && found.rows && isSeries(movie)) {
                    var grouped = new Map();
                    found.rows.forEach(function (row) {
                        if (row.season == null || row.episode == null) return;
                        rememberEpisode(row.season,row.episode);
                        if (!grouped.has(row.season)) grouped.set(row.season,[]);
                        grouped.get(row.season).push(row);
                    });
                    grouped.forEach(function (rows,number) {
                        seasons.push({number:number,label:'Сезон '+number,load:function (loaded) { loaded(rows); }});
                    });
                }
                if (found && found.media && found.media.seasons) seasons = found.media.seasons.map(function (s) {
                    s.episodes.forEach(function (ep) { rememberEpisode(+s.number,+ep.episode); });
                    return {number:+s.number,label:'Сезон '+s.number,load:function (loaded) {
                        loaded(s.episodes.slice().sort(function (a,b) { return +a.episode - +b.episode; }).map(function (ep) {
                            var label = 'Серия '+ep.episode, code = 'S'+s.number+':E'+ep.episode;
                            return {season:+s.number,episode:+ep.episode,title:ep.name || label,overview:ep.overview || ep.description,still:ep.still_path,subtitle:withQuality('Collaps',ep.maxQuality),action:function (transition) {
                                function launch() { choosePlayback(title+' · '+code,ep,ep.hls,undefined,movie,+s.number,+ep.episode,transition); }
                                if (ep.maxQuality) launch();
                                else checkPlaylist(ep.hls,function (ok,tier) {
                                    if (!alive || source !== key || selectedSeason.label !== 'Сезон '+s.number) return;
                                    if (!ok) {
                                        if (transition && transition.failed) transition.failed();
                                        else lampa.Noty.show('Видео недоступно');
                                        return;
                                    }
                                    ep.maxQuality = tier;
                                    found.media.maxQuality = Math.max(found.media.maxQuality || 0,tier || 0);
                                    launch();
                                },function () { return alive && source === key; });
                            }};
                        }));
                    }};
                });
                if (seasons.length) {
                    var latest = watchHistory(movie,knownEpisodes).latest;
                    showSeason(seasons.find(function (s) { return latest && +s.number === latest.season; }) || seasons[0]);
                    return;
                }
                var rows = rowsFor(found);
                if (!film && /^(lordfilm|cdnvideohub)$/.test(key) && rows.some(function (row) { return row.episode != null; }))
                    updateSourceAvailability(key,true);
                draw(rows,found && found.notice);
            }
            done(verified[key]);
        }
        function enrichSource(key,found) {
            if (!minutes && found.minutes && found.minutes()) { minutes = found.minutes(); renderMovieMeta(); }
            if (found.probeQuality) found.probeQuality(function (finished) {
                if (!alive) return;
                found.probeDone = finished;
                refreshSourceLabel(key);
            });
        }
        function pump() {
            if (!alive) return;
            if (!displayed) {
                var key = verified[preferred] && preferred;
                if (key) displaySource(key);
                else if (checked[preferred] && !verified[preferred]) {
                    var fallback = !userSelectedSource && order.find(function (key) { return sourceAvailability[key] === true; });
                    if (fallback) { switchSource(fallback); return; }
                    displayed = true;
                    sourceButton.text('Источник · '+sources[preferred]);
                    var state = checked[preferred];
                    var message = state === 'temporary' ? sources[preferred]+' временно не отвечает.' :
                        state === 'access' ? sources[preferred]+' отказал в доступе к этой карточке.' :
                        state === true ? sources[preferred]+' не вернул варианты просмотра для этой карточки.' : state;
                    draw([],message+' Откройте меню источников, чтобы повторить загрузку или выбрать другой источник.');
                }
            }
        }
        function startCheck(key) {
            var ticket = ++checkRevision;
            if (film) closeRequests(film.voiceProbe);
            var result;
            function current() {
                return alive && (ticket === checkRevision ||
                    preferred === key && result && verified[key] === result);
            }
            inFlight = true;
            delete checked[key];
            delete verified[key];
            function load(retried) {
                availableSource(key,movie,sources[key],current,function (found,reason,notice) {
                    if (!current()) return;
                    var routed = key === 'lordfilm' ? routeCard : webRoutes;
                    if (film && !routed && !found && reason === 'temporary' && !retried && /^(cdnvideohub|lordfilm)$/.test(key)) {
                        load(true); return;
                    }
                    inFlight = false;
                    checked[key] = found ? true : reason === 'abort' ? 'temporary' : notice || reason || true;
                    if (found) verified[key] = result = found;
                    if (key !== 'z01' && (!found || !found.preview)) updateSourceAvailability(key,!!found);
                    if (!found && !reason && !qualityCache(movie,key,undefined,film)) qualityCache(movie,key,0,film);
                    if (found && key !== 'hdhub' && found.quality())
                        qualityCache(movie,key,qualityLabel(found.quality())+(isSeries(movie) ? ' · по проверенной серии' : ''),film);
                    refreshSourceLabel(key);
                    pump();
                    if (found) enrichSource(key,found);
                },true,current,film,false,routeCard);
            }
            load(false);
        }
        this.create = function () {
            if (!$('#open4k-list-style').length) $('<style id="open4k-list-style"></style>').text(
                '.o4-view .o4-tools{gap:0;padding:.2em 0 .35em}.o4-tools .o4-chip{margin:.2em .55em .2em 0}'+
                '.o4-view .o4-list{min-height:0;overflow-anchor:none}.o4-list .o4-row{min-height:5.6em;margin:.65em 0}'+
                '.o4-list .o4-row>img{height:5.6em;width:9.95em}.o4-list .o4-episode{min-height:7.1em}'+
                '.o4-list .o4-episode-summary{-webkit-line-clamp:3}.o4-list .o4-copy{padding:.8em 1em}'+
                '.o4-list.o4-row-focused .o4-row:not(.focus){opacity:.67}.o4-list .o4-row.focus{background:rgba(53,61,65,.96)}'
            ).appendTo('head');
            if (!$('#open4k-episode-style').length) $('<style id="open4k-episode-style"></style>').text(
                '.o4-episode .o4-frame{position:relative;flex:0 0 10.7em;align-self:stretch;min-height:6.1em;background:rgba(255,255,255,.05)}'+
                '.o4-row .o4-frame img{position:absolute;width:100%;height:100%;object-fit:cover}.o4-frame img:not([src]){display:none}'+
                '.o4-episode-number{position:absolute;bottom:.45em;left:.55em;padding:.2em .48em;border-radius:.3em;background:rgba(0,0,0,.78);font-size:.82em;font-weight:bold}'+
                '.o4-episode-summary{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:.3em;font-size:.91em;line-height:1.3;opacity:.84}'
            ).appendTo('head');
            if (lampa.Timeline && lampa.Timeline.listener) {
                lampa.Timeline.listener.follow('update',refreshHistory);
                lampa.Timeline.listener.follow('read',refreshHistory);
            }
            if (lampa.Storage.listener) lampa.Storage.listener.follow('change',accountChanged);
            if (!$('#open4k-history-style').length) $('<style id="open4k-history-style"></style>')
                .text('.o4-row .o4-copy{flex:1;min-width:0}.o4-copy .time-line-details{font-size:.9em}').appendTo('head');
            if (!$('#open4k-film-loader').length) $('<style id="open4k-film-loader"></style>').text(
                '.o4-film-loading{display:flex;align-items:center;padding:1.2em 0}.o4-film-loading:before{content:"";width:1em;height:1em;margin-right:.75em;border:.14em solid rgba(255,255,255,.3);border-top-color:currentColor;border-radius:50%;animation:o4-spin .9s linear infinite}@keyframes o4-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.o4-film-loading:before{animation:none}}'
            ).appendTo('head');
            if (!$('#open4k-layout').length) $('<style id="open4k-layout"></style>').text(
                '.o4-view{display:flex;height:100%;padding:1.4em;box-sizing:border-box;gap:2em}.o4-info{width:26%;flex-shrink:0;overflow:hidden}.o4-poster{width:42%;border-radius:.5em}.o4-meta,.o4-detail,.o4-genres{opacity:.76;font-size:.88em}.o4-meta{margin:1em 0}.o4-name{font-size:1.85em;font-weight:700;line-height:1.1;margin:.5em 0}.o4-summary{margin-top:1.4em;line-height:1.45;opacity:.88}.o4-main{flex:1;min-width:0;display:flex;flex-direction:column}.o4-tools{display:flex;flex-wrap:wrap;gap:.65em;padding:.25em}.o4-chip,.o4-row{background:rgba(18,22,24,.76);border-radius:.5em;cursor:pointer}.o4-chip{padding:.8em 1em}.o4-list{overflow-y:auto;flex:1;padding:.3em}.o4-history,.o4-empty{padding:1em 0;opacity:.8}.o4-row{display:flex;align-items:center;min-height:4.7em;margin:.6em 0;overflow:hidden}.o4-row img{width:8em;height:4.7em;object-fit:cover}.o4-copy{padding:.65em 1em}.o4-label{font-size:1.24em}.o4-detail{margin-top:.35em}.o4-view .focus{outline:3px solid currentColor;outline-offset:-3px}'
            ).appendTo('head');
            this.activity.loader(false); this.activity.toggle();
            sourceButton.text('Источник · '+sources[preferred]); queryButton.text('Поиск · '+query);
            refreshHistory();
            showLoading();
            startCheck(preferred);
            warmSourceQualities();
            return root;
        };
        this.start = function () {
            startContentNavigation(focus,rightFromList,stepRow);
        };
        this.render = function () { return root; };
        this.pause = this.stop = function () {};
        this.destroy = function () {
            alive = false;
            closeRequests(qualityWarm);
            closeRequests(routeCard);
            if (routeCard) {
                routeCard.catalog.clear();
                routeCard.catalogPending.clear();
                routeCard.checkedMedia.clear();
                routeCard.checkingMedia.clear();
                routeCard.manifests.clear();
            }
            Object.keys(verified).forEach(function (key) {
                if (verified[key].cancelPlayback) verified[key].cancelPlayback();
            });
            if (film) {
                closeRequests(film.playback);
                closeRequests(film.voiceProbe);
                closeRequests(film);
                film.catalog.clear();
                film.catalogPending.clear();
                film.hubCatalog.clear();
                film.hubPending.clear();
                film.voiceTiers.clear();
                film.checkedMedia.clear();
                film.checkingMedia.clear();
                film.quality = Object.create(null);
                film.playback = null;
                verified = Object.create(null);
            }
            if (lampa.Timeline && lampa.Timeline.listener) {
                lampa.Timeline.listener.remove('update',refreshHistory);
                lampa.Timeline.listener.remove('read',refreshHistory);
            }
            if (lampa.Storage.listener) lampa.Storage.listener.remove('change',accountChanged);
            root.remove();
        };
    }

    function openCard(movie) {
        if (lampa.Component && lampa.Activity && window.$) {
            lampa.Component.add('open4k_movie', MovieScreen);
            lampa.Activity.push({ component: 'open4k_movie', title: menuTitle, movie: movie });
            return;
        }
        var request = ++cardRequest;
        function current() { return request === cardRequest; }
        availableSource('collaps',movie,names.collaps,current,function (found) {
                if (!current()) return;
                function alternatives() {
                    var keys = Object.keys(names).filter(function (key) {
                        return trialSources.indexOf(key) < 0 && key !== 'collaps' && (key !== 'archive' || !isSeries(movie) || archiveSample(movie));
                    });
                    var rows = [], remaining = keys.length;
                    function showSources() {
                        var trials = trialSources.map(function (key) {
                            return {title:names[key],subtitle:'Пробный источник',action:function () {
                                availableSource(key,movie,names[key],current,function (result,reason,notice) {
                                    if (!current()) return;
                                    if (result) showResult(key,result);
                                    else lampa.Noty.show(notice || reason || names[key]+' не вернул варианты просмотра.');
                                },true);
                            }};
                        });
                        showPicker(cardTitle(movie),rows.filter(Boolean).concat(trials),'content');
                    }
                    function showResult(key,result) {
                        function showEpisodes(episodes,back) {
                            if (!episodes.length) { lampa.Noty.show('Источник не вернул серии для этой карточки'); return; }
                            showPicker(names[key],episodes.map(function (episode) {
                                return {title:episode.title,subtitle:episode.subtitle,action:function () {
                                    playSeason(episodes.filter(function (row) { return row.season === episode.season; }),episode);
                                }};
                            }),'content',back);
                        }
                        if (result.seasons) {
                            function showSeasons() {
                                showPicker(names[key],result.seasons.map(function (season) {
                                    return {title:season.label,action:function () {
                                        season.load(function (episodes,notice) {
                                            if (!current()) return;
                                            if (notice) lampa.Noty.show(notice); else showEpisodes(episodes,showSeasons);
                                        });
                                    }};
                                }),'content',showSources);
                            }
                            showSeasons();
                        } else if (isSeries(movie) && result.rows.some(function (row) { return row.episode != null; })) {
                            showEpisodes(result.rows,showSources);
                        } else showPicker(names[key],result.rows,'content',showSources);
                    }
                    keys.forEach(function (key,i) {
                        availableSource(key,movie,names[key],current,function (result) {
                            if (!current()) return;
                            if (result && (result.seasons || result.rows.length)) rows[i] = {
                                title:withQuality(names[key],result.quality()),action:function () { showResult(key,result); }
                            };
                            if (!--remaining) showSources();
                        });
                    });
                }
                if (found) found.action(null,alternatives);
                else if (movie.release_date || movie.first_air_date || collapsIds(movie).length || archiveSample(movie)) alternatives();
                else lampa.Noty.show('Для этой карточки нет доступных источников');
        });
    }

    function upgradeOpenMovie() {
        var activity = lampa.Activity;
        if (!activity || !activity.all || !activity.replace || !lampa.Component) return;
        if (lampa.Player && typeof lampa.Player.opened === 'function' && lampa.Player.opened()) return;
        var stack = activity.all();
        var screen = activity.active();
        if (!screen || screen.component !== 'open4k_sources' || !/ · Collaps$/.test(screen.title) ||
            !Array.isArray(screen.rows) || !screen.rows.some(function (row) { return row.title === 'Воспроизвести'; })) return;
        var previous = stack[stack.length - 2];
        if (!previous || previous.component !== 'full') return;
        var movie = previous.movie || previous.card;
        if (!movie || !movie.id) return;
        movie = window.$.extend({}, movie, { source: movie.source || previous.source,
            media_type: movie.media_type || previous.method });
        lampa.Component.add('open4k_movie', MovieScreen);
        activity.replace({ component: 'open4k_movie', title: menuTitle, movie: movie }, true);
    }

    function addCardButton(event) {
        if (event.type !== 'complite' || !event.body || !event.data || !event.data.movie) return;
        var movie = event.data.movie;
        if (!cardTitle(movie) || event.body.find('.open4k-card-button').length) return;

        var buttons = event.body.find('.buttons--container').first();
        if (!buttons.length) buttons = event.body.find('.full-start-new__buttons, .full-start__buttons').first();
        if (!buttons.length) return;

        var warmedAt = 0;
        window.$('<div class="full-start__button selector open4k-card-button">' + icon + '<span>' +
            'Смотреть · ' + menuTitle + '</span></div>')
            .on('hover:focus', function () {
                if (!isSeries(movie) && lampa.Component && lampa.Activity) return;
                if (Date.now()-warmedAt < 30000) return;
                warmedAt = Date.now();
                var search = queryString(catalogQuery(movie));
                var preferred = lampa.Storage && lampa.Storage.get('open4k_default_source','cdnvideohub') || 'cdnvideohub';
                if (preferred === 'cdnvideohub' && directVideoHubAvailable()) return;
                if (['cdnvideohub','lordfilm','hdvb','veoveo'].indexOf(preferred) >= 0)
                    readCatalog('https://z01.online/lite/'+preferred+search,function () {});
            })
            .on('hover:enter', function () {
                (pagesHost ? pagesHost.runtime.openCard : openCard)(movie);
            })
            .prependTo(buttons);
    }

    function init() {
        registerSettings();
        var open = function () {
            (pagesHost ? pagesHost.runtime.showCatalog : showCatalog)(lampa.Controller.enabled().name || 'content');
        };

        if (lampa.Menu && typeof lampa.Menu.addButton === 'function') {
            lampa.Menu.addButton(icon, menuTitle, open);
        } else {
            window.$('<li class="menu__item selector"><div class="menu__ico">' + icon +
                '</div><div class="menu__text">' + menuTitle + '</div></li>')
                .on('hover:enter', open).appendTo('.menu .menu__list:first');
        }
        lampa.Listener.follow('full', function (event) {
            (pagesHost ? pagesHost.runtime.addCardButton : addCardButton)(event);
        });
        if (pagesHost) pagesHost.start();
    }

    if (pagesHost && !pagesHost.publish(document.currentScript, {
        showCatalog: showCatalog,
        addCardButton: addCardButton,
        openCard: openCard
    })) return;
    if (window.open4kPluginLoaded) {
        if (window.appready) { upgradeOpenMovie(); registerSettings(); }
        return;
    }
    window.open4kPluginLoaded = true;

    if (window.appready) init();
    else lampa.Listener.follow('app', function (event) {
        if (event.type === 'ready') init();
    });
}());
