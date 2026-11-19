// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { FakeEventSource } from '@/test/fakes';
import { EventStream } from './events';
import { _setProject, currentProject, projectPage, withProject } from './project';
import * as u from './urls';

afterEach(() => { _setProject(undefined); history.replaceState(null, '', '/'); FakeEventSource.reset(); });

describe('project of the page', () => {
  it('reads ?project= once; absent and (home) are the flat home', () => {
    history.replaceState(null, '', '/?project=game-a#canvas:x');
    expect(currentProject()).toBe('game-a');
    _setProject(undefined);
    history.replaceState(null, '', '/?project=(home)');
    expect(currentProject()).toBeNull();
    _setProject(undefined);
    history.replaceState(null, '', '/');
    expect(currentProject()).toBeNull();
  });

  it('unbound: every URL is unchanged', () => {
    _setProject(null);
    expect(withProject('/api/assets')).toBe('/api/assets');
    expect(u.canvasPng('x', { v: '3' })).toBe('/api/canvas/x/png?v=3');
  });

  it('bound: /api/ URLs gain project once; health, projects and non-api URLs do not', () => {
    _setProject('a.b');
    expect(withProject('/api/assets')).toBe('/api/assets?project=a.b');
    expect(withProject('/api/activity?limit=600')).toBe('/api/activity?limit=600&project=a.b');
    expect(withProject(withProject('/api/graph'))).toBe('/api/graph?project=a.b');
    expect(withProject('/api/health')).toBe('/api/health');
    expect(withProject('/api/projects')).toBe('/api/projects');
    expect(withProject('/')).toBe('/');
    expect(u.canvasPng('x', { v: '3' })).toBe('/api/canvas/x/png?v=3&project=a.b');
    expect(u.thumbUrl('model', 'm', 2)).toBe('/api/model/m/thumb.png?v=2&project=a.b');
    expect(u.exportFile('p/q.png', { download: true })).toBe('/api/export-file?path=p%2Fq.png&download=1&project=a.b');
  });

  it('bound: the event stream listens to the project only', () => {
    _setProject('a');
    const s = new EventStream({ onEvent() {}, onOpen() {}, onDown() {}, makeSource: FakeEventSource.make });
    s.start();
    expect(FakeEventSource.last().url).toBe('/api/events?project=a');
    s.stop();
  });

  it('page URL of a project', () => {
    expect(projectPage('a')).toBe('/?project=a');
    expect(projectPage('(home)')).toBe('/');
    expect(projectPage(null)).toBe('/');
  });
});
