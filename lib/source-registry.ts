import 'server-only';
import { deliver, objectOrigin } from './media-delivery.ts';
import { b2Origin } from './delivery/ticket.ts';
import { readerRegistry } from './registry-runtime.ts';
import { episodeSources, isReleaseEpisode, isReleaseMovieInCountry, movieSources, type RegistrySource } from './registry-schema.ts';
import type { MediaItem } from '../types/movie';
import type { MediaSource, PlaybackOptions } from '../types/playback';

export { registryPath } from './registry-runtime.ts';

export async function readRegistry(target?: {type:'movie'|'tv';id:number}) {
  try {
    return await readerRegistry().read(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      console.error(JSON.stringify({event:'playback_registry_unavailable'}));
    return [];
  }
}

export async function availableMovieIds(country?:string) {
  const entries = await readRegistry();
  return [...new Set(entries.filter(entry=>isReleaseMovieInCountry(entry,country) && deliver(entry,country)).flatMap(({target}) =>
    target.type === 'movie' && target.namespace === 'tmdb' ? [target.tmdbId] : []))];
}

export async function withPlaybackAvailability(items: MediaItem[]) {
  const movies = new Set(await availableMovieIds());
  return items.map(item => ({...item, playbackAvailable: item.type === 'movie' && movies.has(item.tmdbId ?? 0)}));
}

export async function playbackOptions(type: 'movie' | 'tv', id: number, country?:string): Promise<PlaybackOptions> {
  return resolvePlayback(await readRegistry({type,id}),type,id,country);
}

export function resolvePlayback(entries:RegistrySource[],type:'movie'|'tv',id:number,country?:string):PlaybackOptions {
  const storage=b2Origin(process.env.STREAMFRAME_B2_REGION);
  const ticketed=new Set<string>();
  entries=entries.flatMap(entry=>{
    const playable=deliver(entry,country);
    if(!playable) return [];
    if(storage && new URL(entry.url).origin===objectOrigin) ticketed.add(entry.id);
    return [playable];
  });
  const transport=(source:MediaSource)=>ticketed.has(source.id)?{...source,ticketStorageOrigin:storage}:source;
  if (type === 'movie') {
    const released = entries.filter(entry=>entry.target.namespace==='tmdb' && entry.target.tmdbId===id && isReleaseMovieInCountry(entry,country));
    const sources = movieSources(released, id).map(transport);
    return { availability: sources.length ? 'available' : 'unavailable', sources, episodes: [],artwork:released.find(entry=>entry.supplierRelease?.artwork)?.supplierRelease?.artwork };
  }
  const released=entries.filter(entry=>entry.target.namespace==='tmdb' && entry.target.tmdbId===id && isReleaseEpisode(entry,country));
  const coordinates = new Map<string, { season:number; number:number; title:string; duration:string; nextEpisodeId?:string|null }>();
  for (const {target,supplierRelease} of released) {
    if (target.namespace !== 'tmdb' || target.type !== 'episode' || target.tmdbId !== id || !supplierRelease) continue;
    const key=`tv:${id}:season:${target.season}:episode:${target.episode}`;
    if (!coordinates.has(key)) coordinates.set(key,{season:target.season,number:target.episode,title:supplierRelease.title,
      duration:`${Math.round(supplierRelease.durationSeconds/60)} min`,nextEpisodeId:supplierRelease.nextEpisodeId});
  }
  const episodes = [...coordinates].map(([key, episode]) => {
    const sources = episodeSources(released, id, episode.season, episode.number).map(transport);
    return {...episode,id:key,source:sources[0],sources};
  }).sort((a,b) => a.season-b.season || a.number-b.number);
  return { availability: episodes.length ? 'available' : 'unavailable', sources: [], episodes,artwork:released.find(entry=>entry.supplierRelease?.artwork)?.supplierRelease?.artwork };
}
