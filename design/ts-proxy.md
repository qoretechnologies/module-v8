Copyright 2026 Qore Technologies, s.r.o.

# TS Proxy Design

## Overview
The TypeScript proxy (ts-proxy) is a helper process used by the V8 module to run
TypeScript/JavaScript actions out of process. Qore code communicates with the
proxy over a UNIX domain socket using a simple length-prefixed YAML protocol.
This separation lets Qore isolate JS execution, restart it on failures, and
manage event listeners without blocking core worker threads.

## Architecture
- Parent side: `JavaScriptProgramProxy` in `qlib/TypeScriptActionInterface`.
  It owns the child process, performs command/response I/O, and tracks event
  state.
- Child side: `bin/ts-proxy`, which receives commands, executes actions, and
  replies with results or errors.
- Master listener: a per-process UNIX socket used by the child to signal startup
  and to establish event sockets. Its file is `ts-proxy-<pid>-<UUID>.sock` (the
  UUID without dashes) in the directory for temporary files, or in `/tmp` if the
  path has more than 103 bytes, the limit of a socket path on macOS. The UUID
  makes the name unique when containers share the directory, so an existing file
  is never removed before the bind: it can only be another server's. The file
  has the mode `0600`, set before the socket listens: only processes of the same
  user (and of root) can connect. If other users can write to the directory, it
  must have the sticky bit (as `/tmp` has), or they can replace the files in it.

### Command Flow
1) Parent starts the child (`ts-proxy`) and waits for a `CC_STARTED` message on
   the command queue, for at most the startup timeout
   (`JavaScriptProgramProxy::setStartupTimeout()`, `QORE_TYPESCRIPT_PROXY_STARTUP_TIMEOUT_SECS`, 60s by
   default). A child that exits first fails the start at once; a child that has not started in time is
   terminated. The child gets the parent's process environment as it is when the
   child is started (`JavaScriptProgram::getEnvironment()`, which copies it under
   Qore's environment lock), not the `ENV` hash, which is the environment of the
   parent when it started and misses its `setenv()` and `unsetenv()` changes. The
   `env` option of `Process` replaces the child's environment, so the copy is
   passed with the child's own variables: `TS_PROXY_PROCESS_KEY` and the parent's
   call time limit in `QORE_TYPESCRIPT_CALL_TIMEOUT_SECS`, so the child applies it
   to the calls it runs.
   One thread, the master listener, accepts the connections of all children and reads the first message of each
   (`CC_STARTED`, or `CC_EVENT_START` for an event connection). It polls the connections whose message is not complete
   together with the listening socket (`FirstMessageReader`), so a child that is slow does not hold up the others, and
   its message can arrive in parts. A message has the startup timeout to arrive, as set when the connection is
   accepted, and at least 60s (`FirstMessageTimeout`); then the connection is closed. A child that was started before
   the startup timeout was lowered waits for the longer time, but its connection can have the shorter one. A size below
   1 or above 4096 bytes (`MaxFirstMessageSize`) is refused before anything more is read. When 256 connections
   (`MaxFirstMessages`) have no complete message, another one takes the place of the oldest one that has sent nothing,
   or of the oldest one; this can be a child that is slow, whose start then fails.
2) Parent sends commands with `sendCommandArgs()`:
   - `APP-CALL`, `SETUP-EVENT`, `GET-DYNAMIC-OPTIONS`, etc.
   - an `APP-CALL` has the directory of a dynamic app as an argument of its own,
     which the parent takes from its registration of the app
     (`getDynamicAppPath()`). A child that does not have the app loads it from
     there; the arguments of the function are only given to the function. The
     other commands have no directory.
3) Child executes and replies with `CC_OK` or `CC_ERR`. An `APP-CALL` is run with its
   time limit (the action's `io_timeout_secs`, or the module's call time limit),
   and the child reports a call that exceeds it. The parent waits for the limit
   plus `DefaultRequestTimeout` (90s). Other commands wait
   `DefaultRequestTimeout`, except `RELEASE-EVENT` (see Event Release below).
4) Parent validates responses and propagates errors.
5) A command that ends without its complete reply ends the child (see Commands
   without a Reply below).

## Commands without a Reply
The child answers the commands in their order. Two rules keep the commands and their replies together:
- `sendCommandArgs()` counts a command as unanswered from the start of its send until its complete reply has been read
  (`CC_OK`, or `CC_ERR`, an error that the child reports itself). When the command ends in that time, whatever the
  reason (the thread is cancelled or interrupted, the reply is late, cannot be read or parsed, or is the reply to
  another command), `endUnansweredChild()` closes the command socket and terminates the child, and the next command
  starts a new one. This runs with the cancellation deferred (`defer_thread_cancel()`), waits for the end of the process
  (`terminateAndWait()`), and raises no exception, so the first error stays. It ends the process and the socket that
  got the command, never a child that another thread has started meanwhile. The command is not sent again; one
  whose child had ended by itself, or whose socket was closed, before a reply arrived can be (see Commands that Are Sent
  Again).
- Each command has a number (`no`), which `TypeScriptProxy::makeSend()` repeats in its reply. A reply with another
  number, or with none, is not accepted: the command fails with `CMD-ERROR`, and the child is ended.

The parent and the child must therefore load the same version of the `TypeScriptProxy` module. A child of an older
version sends no numbers: the first command fails with an error that says so. A child of version 1.1 does not know
`APP-CALL`: it logs `CMD-ERROR` and ends without an answer, so the call fails with `CHILD-PROCESS-ENDED`; a call that
can be repeated is first tried on new children. A child of version 1.2 or newer refuses the `CALL` of an older parent
with `PROTOCOL-ERROR`, as it has no directory of the app: a process that runs during an upgrade must be started again.

What is lost with the child: a record search ends with `SEARCH-ERROR` when its next records are read. For an event
source, the listener sees the end of the child and restarts it with its events, as when a child ends by itself. When
the first setup of an event ends without a reply, its observer is removed, and a restarted child does not start the
event, unless other observers were added while the setup ran (see below). When the setup after a restart does, there is
no listener yet that could see the end of the child: the thread that restarts it tries again, at most
`RetryCounter::MaxRestarts` times in all, and then calls `terminated()` on the observers, as when the event function
ends by itself (`startRestartThread()`).

A child can close its event socket and go on. The restart thread waits for its end and ends it when the wait runs out,
but only while the event source is still registered: that is decided, and the child is signalled, with the global lock
held, with which an event source is released. After the release the proxy is back in the pool, with the same child,
which can run something else. Each event source therefore has a number in its proxy (`EventSourceInfo::no`), by which a
thread that acts for it later knows it.

The pool gives each running event provider a proxy, and so a child process, of its own (qore#9908): two providers of the
same action can have different connections, options and positions, and equal ones do not stay equal. A restarted child
gets the options and the position of its own provider. Only the observers registered with one provider share its run. A
stopped provider's proxy goes back to the pool and is used again; after a failed release it does so without its child,
and the next command starts a new one. A release that is refused (`EVENT-ERROR`: the proxy does not have the event or
the observer) gives nothing back.

Each event source also asks its service for new events itself: two triggers with equal options make twice as many
requests as one.

### Unused Children
A proxy is unused while it is in the pool's `IdleProxies` object: no call, search or event source has it. An event
source without events, and one that is set up, restarted or released, has its proxy among the active ones (`amap`), so
the pool never decides by the events. The pool gives out the proxy that was used last, so that the others can reach the
idle time (`setChildIdleTimeout()`, qore#10466).

One thread for each pool ends the children. It waits on a condition with the global lock until the first proxy, which
has been unused for longest, reaches the idle time on the monotonic clock, or without a limit if there is no more than
`MinProcesses` or no idle time; it is woken when a proxy too many becomes unused, when the idle time changes and when
the pool is destroyed. It takes the proxy out of the pool with the lock held, so that no other thread gets it, and
deletes it without the lock, as `shutdownAll()` does: another reference, for example of a listener thread, does not
delay the end of the child. The destructor waits for the proxy's event listener thread, which can still be in the code
of an observer when the listener itself released the event source; the ends of further children wait then, and so does
a shutdown.

The thread has a reference to `IdleProxies` only, never to the pool, or a pool that is only dropped would not be
destroyed. The pool starts it as the last step of its constructor, and its destructor tells it to end and waits for it
before it ends the other proxies. The cancellation of the thread is deferred. In a child process of `fork()`, the
thread does not exist: the destructor of an inherited pool takes no lock and waits for nothing.

### The Limit of the Event Sources
`EventSourcePlaces` counts the event sources of a pool under the global lock. A place is taken before anything else in
`JavaScriptThreadProcessPool::setupEventSource()`, also before a new proxy is created, for which the lock is released,
and it is given up when the setup fails or the release has returned; `ProxyCacheInfo::event_source` marks the proxies
with a place. A restart of the child happens in the same proxy and changes nothing.

The updates of one provider, and its start by `observersReady()`, run one after the other in the order of the calls:
`turns` has the TIDs of the threads, and the first one has its turn. It is a queue and not a lock, so `m` is free
while the child process releases the event source and the listener calls `terminated()`. A call in the thread that has
the turn is refused, as it would wait for itself. `stop()` takes no turn: it ends the events also during an update,
and `end_count` tells the update that it must not start them again. The destructor ends the waiting updates and waits
for the running one. A stop waits for the event listener, so an observer that updates or starts the provider while it
handles one of its events is refused as well: `delivering` has the threads that give events to the observers.

Sandboxed code cannot stop an event source that runs in a child process, and `stop()` refuses it also while an update
is between the stop and the start, when the provider has no proxy. An update by sandboxed code is refused before
anything changes, as no sandbox governs the event function that it starts again. The exception is the host's own code
without limits for its I/O (`TenantActionRunner::isHostWithoutLimits()`): its update stops and starts the event source
as the module's own code (`restartEvents()`, called as a trusted build), so the checks for the caller's sandbox pass.
The interrupt of that sandbox is not seen during the restart: the wait for the event function to return is limited in a
child process (90 seconds), and has no limit in the current process, as for an update by code that no sandbox governs.

`updateConnectionObjects()` stops the event source and starts it again. It gives the release an `EventSourcePlace`
object, which gets the place in the same section in which the proxy becomes unused, so that no other start can take it,
and gives that object to the setup. The object belongs to the updating thread, which gives up a place that was not used
on every path, also when it is cancelled. A place of a pool that has been destroyed since is not used in another pool.

### More Observers of a Proxy
A proxy itself can have more observers of its event (`addEventSourceLocked()`), which the pool does not use. Such an
observer is added at once, also while the setup of the event still runs, and is told that the event source is ready.
When that setup fails, for any reason, only the first observer gets the error. For the others, the child is ended if it
still runs, and the restart thread sets up the event on a new one (`restartForObservers()`). When all attempts have
failed, when the thread fails, or when the event function ends by itself, the event source is marked as ended with the
global lock held (`endEventSource()`), and the observers that it has then are told with `terminated()`.
`supportsEvent()` returns False for an event source that has ended.

## Commands that Are Sent Again
When the child ends, or its command socket is closed, before a reply has arrived, the parent starts a new child and sends
the command again, at most `RetryCounter::MaxRestarts` times, but not a call that can have changed something. This layer
does not know what an app's function does, so the rule goes by the type of the function (`AsyncCallInfo::type`):
- sent again: the commands other than `CALL`, which read, or set something up in the child itself and are lost with it,
  and the calls listed in `JavaScriptProgramProxy::RepeatableCalls`, whose functions only return values, types, tables,
  records or the format of an event's data
- sent once: every other call, also of a type that is not known: an action, a change of records, a transaction, a webhook
  registration, a function that runs after a login. When the child ends, or its socket is closed, before the complete
  reply has arrived, also after a part of it, the call fails with `CHILD-PROCESS-ENDED`; when the reply does not arrive
  in time, it fails with `TS-ACTION-TIMEOUT` (see Command Flow for the time). Both descriptions say that the call may
  have been carried out, and both arguments have `may_have_completed` with `True` and the socket's error, without
  `alterr`. No socket error is given to the
  caller itself, as callers repeat a call after such an error. The next command starts a new child. The
  functions for the request and response type of an action are called with the type of the action itself, and are sent
  once, too
- a call that is sent once is still sent again when it is certain that the child has not run it. The child reads a command
  completely before it runs it, so it has not run one that was not sent completely. On Linux, the end of a child that had
  not read everything gives `ECONNRESET`, and an end of file otherwise (`isCommandUnread()`); other systems do not tell
  the two apart. The data that was not read can also be the `EXIT` of a proxy that is destroyed while its child runs the
  call, so the reset proves nothing then, and the call fails with `CHILD-PROCESS-ENDED`. The proxy is marked as closing
  before `EXIT` is sent, which is the only command that is sent while another one runs

A child that ended while no command ran is noticed before the next command is sent (`readIdleMessages()`), so that this
command goes to a new child and does not fail. Only a status message can be waiting there; any other message ends the
child, and is never taken for the reply to the next command.

## Cancelled Threads
A lock and a wait raise the pending error of a cancelled thread, so cleanup code that takes a lock runs with
`defer_thread_cancel()`, or its state would stay behind:
- a restart ends for every other thread that waits for it (`checkRestart()`), whether it succeeds, fails or is
  cancelled. The thread that waited sends its command again, and starts the child itself if there is none
- a child whose start fails or is cancelled is ended, and the proxy has no command socket. The next command finds that
  before it sends anything (`SOCKET-NOT-OPEN`) and starts a child
- such a child can have connected before it was ended: a start message counts only with the PID of the child that is
  being started.  `ts-proxy` must therefore run in the process that the parent starts, not in a child process of a
  wrapper
- the master listener, which all proxies share, is started and stopped as a whole; Qore itself defers the cancellation
  while a destructor runs
- the pool gets a proxy back from a cancelled thread (`giveBack()`, `releaseSearch()`, `setupEventSource()`,
  `releaseEventSource()`). A search or an event function that was not released in the child ends with the child

## Event Listener Flow
Event actions require a dedicated event socket. The child notifies the parent
with `CC_EVENT_START`, and the parent spins up a listener thread per proxy.
The listener dispatches events to registered observers and detects premature
event termination. If the listener exits unexpectedly, the parent triggers a
restart attempt for the proxy.

Each listener thread has its own control (`EventListenerControl`: the pipe that
wakes it up, its stop flag and its TID), which the proxy holds in `es_ctl` under
the leaf lock `es_ctl_m`. A listener can end by itself: it is started by the
master listener when the event connection arrives, which can be after the event
has been released, and it ends when its socket is closed. It then clears
`es_ctl` only if it is still its own control, and a stop takes the control under
the lock and uses that object, whose pipe stays open while it is held. With the
state in members of the proxy that each thread cleared when it ended, a listener
that ended by itself cleared the pipe of a stop that was using it, or that of a
listener started after it (module-v8#298, seen under load). The listener gets
the event of the proxy once when it starts, as the release removes it at any
time; it failed with a type error when the event was removed between its check
and its use. An event connection belongs to one event source: `PC_SETUP_EVENT`
carries the number of the event source, the child sends it back in
`CC_EVENT_START`, and `startEventListener()` accepts the connection only if the
proxy still has this event source, when the connection arrives and again when
the listener is installed. The reply to the setup confirms the number; without
it, the setup fails. The listener passes events and positions to its observers
as long as the proxy has the event source (`getEventObservers()` compares the
number): after a cancelled setup, the proxy can have another provider while the
listener still reads messages of the child that has been ended.

A setup that fails after the reply of the child ends the child
(`endEventSetupChild()`), and the next command starts a new one. A failed setup
does not wait for the listener, which can wait for the lock of the provider: it
tells the listener to stop, also in a cancelled thread.

At any time, one thread sets up an event source in a child. Until the setup is
complete, this is the thread of the setup: a restart of the child by another
thread leaves the event source out, and the setup command is sent again also
after such a restart (`RF_REPEAT`). `markEventReady()` completes the setup by
setting `EventSourceInfo::ready`; from then on the restart of the child sets the
event source up. When the setup fails and other observers remain,
`removeEventSource()` sets it, so that the restart thread takes over.

The mark is set and read with the global lock held. A restart thread that finds
an event source that is not ready restarts nothing, and notes the child whose
event connection has ended (`canRestartEvent()`). All children noted during the
setup are kept (`EventSourceInfo::lost_children`), as the restart threads of
different children can come in any order; `markEventReady()` looks for its own
child, and when it finds it, the setup is made again on a new child. All children
that are started for a setup count for one limit, `RetryCounter::MaxRestarts`.

When the event source was released during its setup, `markEventReady()` raises
`EVENT-ERROR`, and the child is ended.

A restart thread that has waited for the restart of another thread compares the
child of its listener with the present one: when they are the same, the new child
has ended as well, and it is started again.

A restart that has set up an event source which was released meanwhile ends the
child.

A proxy being destroyed is never restarted (module-v8#309): its destructor stops the child, whose end closes the
event socket and ends the listener as if the child had ended by itself. The destructor sets `closing` (under the leaf
lock `es_ctl_m`) before it stops anything; the listener starts its restart thread only when its own exit flag and
`closing` are not set, counting it in `restart_cnt` under the same lock (the exit flag is set by a stop without it), and
`checkRestart()` restarts nothing once `closing` is set (it reads it under `m`, then `es_ctl_m`, the order that
`stopChildProcess()` uses when it stops the listener under `m`); the destructor waits for `restart_cnt` to reach zero
when it ends. Nothing is logged with `es_ctl_m` held. A restart thread releases its count before its closure releases
the proxy, so a destructor that the restart thread runs does not wait for itself, and the listener releases the count
on every path on which the thread has not started (the closure cannot capture a proxy whose destruction began, or its
logging raises an exception), or the destructor would wait forever. The listener takes neither `m` nor `es_lock`,
which the destructor and `startEventListener()` hold while they wait for it.

The event source of a proxy (`event`, its observers in `event.omap` and `event_commits`) is changed only with the
global lock held (module-v8#310): `setupEventSource()` registers it under the lock and then sets it up in the child
without it, `addEventSourceLocked()` and `releaseEventSourceLocked()` are called with it, and `removeEventSource()`
takes it. These paths also add and remove the proxy's place in `emap` under the lock; `emap` is changed without it
elsewhere: by the destructor (which can run in a thread that holds the lock, as in `shutdown()`, or that must not wait
for it, as in the master listener), by the abandonment of a forked child's inherited proxies (which takes no lock, as
a thread of the parent could have held it) and by the test helpers `testConnectEventProxy()` and
`testDisconnectEventProxy()`. The release of the last observer removes the event source under the lock
and releases the lock only for the blocking work (stopping the listener, `PC_RELEASE_EVENT`), so nothing
finds the event source being released; a setup meanwhile gets a proxy of its own.

## Event Release
When the last observer of an event is removed (`JavaScriptProgramProxy::releaseEventSourceLocked()`, called by
`JavaScriptThreadProcessPool::releaseEventSource()` and `TypeScriptActionEventDataProvider::stop()`), the parent stops
its event listener and sends `RELEASE-EVENT`. The child sets the stop flag of the event (`should_stop()` returns
`True`) and replies when the event thread has ended, that is when the event function has returned. The wait stays in
the child: the event function owns the child's JavaScript state, and code that does not check `should_stop()` cannot be
stopped safely inside the process; the child has no timer for it.

The wait is bounded in the parent (module-v8#298):
- the deadline is the caller's `release_timeout` argument of the three methods above; without one it is
  `DefaultRequestTimeout` (90s), the time that the parent waits for the reply to any command other than a call, which
  the release used before. `JavaScriptProgramProxy::getReleaseTimeout()` resolves it, and refuses a value that is not
  positive with `EVENT-RELEASE-ERROR` before anything is released: the wait is never unbounded. `stopEvents()` and the
  destructor of the provider use the default
- the parent reads the reply with `waitForResponse()` in its deadline mode: the read of the size of the reply waits
  for the time left until the deadline, so the wait ends when the reply arrives or at the deadline, with no wake-up
  before it; the text of the reply, which the child sends at once after its size, is read with `DefaultIoTimeout`. A
  status message (`CC_STATUS`) on the way is skipped as for any command, and the next read waits for the time left
- when the deadline passes, the parent terminates the child (`killChild()`: `Process::terminate()` sends `SIGKILL`
  and returns when the process module has reaped the child, so it leaves no zombie), which ends the event function,
  and raises `EVENT-RELEASE-TIMEOUT` to the caller, with the `key` of the event, the `pid` of the child and the
  `timeout` in its `arg`. The observer and the event are removed before the release is sent, so the events are
  stopped also then (`TypeScriptActionEventDataProvider::stop()` clears its running state in either case), and the
  pool takes the proxy back
- any other error of the release is logged, and a child that still runs is terminated, as before
- a reply whose size has arrived but whose text does not follow within `DefaultIoTimeout` is not taken for the event
  function: the child is terminated and the error is logged, as for any other error
- `stopEvents()` raises `EVENT-RELEASE-TIMEOUT` as `stop()` does; the destructor of the provider logs it
- the next command of the proxy finds the child ended (the send fails with a broken pipe, or the read sees the end of
  the socket) and restarts it (see Restart Logic); an event setup is then retried on the new child

## Child Process End
Once it has started, the child ends only with `exit()`, which ends the process at once when other threads run,
whatever they do. The end of a program, also one that ends with an unhandled exception, waits for all of its threads,
and an event function has no time limit: it runs until it is stopped, and one with nothing to send never sees that its
parent has ended. A child whose program ended otherwise while an event ran never ended (module-v8#295). So:
- any error but a timeout while reading a command ends the command loop, after which the child calls `exit(0)`. Only the
  wait for the size of a command can time out in this sense (500ms), and the loop then waits again. Once the size has
  arrived, the text is waited for up to `CommandTextTimeout` (30s, twice the time after which the parent gives up a
  send), in one read, as its parts can arrive with any time between them; a text that does not arrive by then is a
  `CMD-ERROR`, as nothing that follows could be read as a command. The end of the parent ends the wait at once. The
  memory for the text grows with the data that arrives, not with the size that is announced
- a send sees the end of the other process as `SOCKET-SEND-ERROR` with `EPIPE` or `ECONNRESET`, or as
  `SOCKET-CLOSED` or `SOCKET-NOT-OPEN` (`isSocketClosedError()`): on the command socket the parent is then closed,
  and the command loop ends when it would send a reply or read the next command; on the event socket the event is
  stopped, as when it is released
- an error that the command loop does not handle ends the child with `exit(1)`
- the event thread waits until the event setup has replied before it runs the event function, and is released also
  when the reply fails: otherwise it waits forever, and with it a release of the event

## Sends on the Command Socket
A message is two sends, its size and then its text. The command loop sends the replies (and the startup message),
and the `SIGUSR1` handler, which runs in Qore's signal thread, sends a `CC_STATUS` message with the stacks of the
other threads. Every send on the command socket goes through `safeSendParent()`, which holds `send_m` for the whole
message, so that no message is sent between the two sends of another one: without it, the parent read a corrupt message
(module-v8#297). The event thread sends only on the event socket, which has no other sender.
- before that, the handler writes the stacks to a new file `ts-proxy-<pid>-<UUID>.log` in the directory for temporary
  files, one for each signal, which only its user can read; an error is logged, and the message is sent all the same.
  No process removes these files
- the signal thread never holds `send_m` when the handler starts; the handler takes only the logger's locks before it,
  when it logs the name of the file or the error, and has released them when it takes `send_m`. Under `send_m`, a send
  takes only the logger's locks, too, which are never held while `send_m` is taken, so it cannot deadlock;
  `releaseEvent()` holds `m` while it sends, so the order is `m` before `send_m`, and nothing takes `m` while holding
  `send_m`
- a send holds `send_m` only until it ends: a closed parent fails it at once (`isSocketClosedError()`, after which
  every send returns at once), and a parent that does not read fails it after `DefaultIoTimeout` (15s); the handler
  can therefore wait that long for a reply that is being sent, and that long again for its own send, and Qore's
  signal thread, which runs it, handles no other signal meanwhile (a `fork()` waits for it too)
- the handler sends nothing before the startup message has been sent: before the socket is connected the send fails,
  which took the parent for closed and ended the child, and the parent reads its first message as the startup message

## Messages on the Command Socket
The child sends two kinds of message on the command socket: the replies to the commands (`CC_OK` and `CC_ERR`, one
for each command, in the order of the commands; and `CC_STARTED`, the first message, which the master listener reads
as the startup message), and the status message (`CC_STATUS`), which the `SIGUSR1` handler sends of its own accord at
any time after the startup message. The parent tells them apart by their type; a reply also has the number of its
command (`no`), and a status message has none.
- the parent reads the command socket only in `waitForResponse()`, while a command waits for its reply, and does not
  read it between commands; a status message sent while no command runs therefore waits in the socket and is read by
  the next command
- a reply is read only from the socket of the child that got the command: another thread can start a new child while a
  command waits, and the new child's socket has the replies to other commands. The waiting command then ends with the
  error of its own socket, which was closed
- `waitForResponse()` logs a status message (at info level, with the stacks of the child's threads) and goes on
  waiting for the reply, so each command gets its own reply (module-v8#299). The message does not extend the wait,
  and does not count as the start of a reply (`reply_started`): a child that ends after it and before its reply is
  restarted and the command retried, as when no message came
- a message of any other type fails closed: `sendCommandArgs()` fails the command with `CMD-ERROR` without retrying
  it, as the child may have run it, and terminates the child. Nothing tells whether such a message is the reply or a
  message of its own accord after which the reply is still to come; skipping it could make the parent read that
  reply as the reply to the next command, and taking it as the reply could leave the real reply to the next command.
  The next command starts a new child, or, for a proxy with an event source, the event listener does when it sees
  the end of its socket. Every message type that a child of this module sends is known to the parent
  of the same version; a new message that a child sends of its own accord must be added to the types that
  `waitForResponse()` skips, in the same release
- the text of a message can arrive in parts with any time between them: it is read with one call that waits for all of
  it (`JavaScriptProgramProxy::recv()`), as a socket is closed when a read times out after a part of its data
- the master listener reads only the first message of a command connection, which is the startup message: the
  handler sends nothing before it (see above). Nothing after this message is read, as a status message or the first
  messages of an event source can follow at once
- the event socket carries only messages that the child sends of its own accord (`CC_EVENT`, `CC_EVENT_CHECKPOINT`,
  `CC_EVENT_TERMINATED`), and no replies: its listener logs and skips a message of an unknown type
- `PC_EXIT` has no reply: the parent does not read the command socket after sending it

## Restart Logic
Restart handling is centralized in `JavaScriptProgramProxy::checkRestart()`.

Key behaviors:
- If the child process is dead and restarting is allowed, the proxy transitions
  into `restarting` state and restarts the process.
- The restart is executed without holding the proxy mutex to avoid deadlocks.
- The `restarting` flag is cleared in all cases, even when restart fails, and
  any waiters are woken up. This prevents `checkRestart()` waiters from blocking
  indefinitely.
- Commands marked `RF_NO_RESTART`, such as event/search release during teardown,
  do not wait behind an active restart. They fail fast because teardown must not
  depend on a restart that may itself be blocked on the event being torn down.
- The restart owner TID is tracked so restart-internal commands cannot wait on
  their own `restarting` state if a nested restart-path error occurs.
- Releasing an event while its proxy is restarting aborts the restarted child
  instead of sending a child `RELEASE-EVENT` command. This prevents a stale event
  setup from surviving after the parent has already removed the observer.
- If a restart fails, the failure is logged and the caller receives an error;
  the proxy is no longer stuck in the restarting state. If the new child did not
  start, the caller gets the error of the start, such as `CHILD-ERROR`, and the
  error of the old child's socket is logged. The `alterr` key of the argument is
  always `SOCKET-CLOSED`, for callers that repeat a command after that error; the
  code of the old error itself depends on when the end was noticed. The key is
  given only here, where no child has run the command or it may be sent again,
  and never with `CHILD-PROCESS-ENDED` or `TS-ACTION-TIMEOUT`. The key
  `may_have_completed` is `False` for a call that is sent once, as no child has run
  it, and is left out for any other command, which a child that ended can have run.
  The description also says that
  the command has not been sent, if no child got it or a part of it, or that the
  call has not been carried out, if it is a call that is sent once (see Commands
  that Are Sent Again). An error of the setup of the event source in the new
  child is not given to the caller of another command, who gets the socket's
  error: the event source can belong to another observer.
- A command that is sent with `RF_NO_EVENT` (an event setup, `SETUP-EVENT`) is
  retried when its own call restarted the child (`checkRestart()` reports it
  with `own_restart`): that restart does not set the event source up again, so
  the retried command is the only setup that runs. It is not retried after a
  restart of another thread that it waited for, which set the event source up
  again itself, nor when no child was restarted. It was not retried before, and an
  event setup sent to a child that had ended (for example, one that a release
  whose deadline passed had terminated) failed with a broken pipe while the child
  was restarted (module-v8#298). The commands that must not run on a new child
  have `RF_NO_RESTART`, with which no child is restarted.
- The rules here are for one command. An action with a REST schema and a
  `response_data_converter` first makes its request without a child process and
  then runs the converter in one, so the service has acted before the command is
  sent. Every error after the answer to a request that is not read-only by its
  HTTP method is therefore raised as `RESPONSE-CONVERSION-ERROR` without an
  `alterr` key and with `may_have_completed` `True`, with the text that is made for logs
  (`TypeScriptActionApiWithSchemaDataProvider::getAnsweredError()`); only a
  cancellation or another stop, and the `TS-TENANT-*` errors, keep their code.
  Of the answer, the text has the HTTP status, and the ID if it is a number.
  The error is made with a pending cancellation deferred, so that a cancelled
  call has this text too.
- A child closes its command socket only by ending, and the parent sees the end
  of the socket before the child has been reaped, while `Process::running()`
  still reports it. When a command's socket fails before any reply has arrived
  (`reply_started`) with an error that the end of a child produces
  (`isChildEndError()`: `SOCKET-CLOSED`; `SOCKET-RECV-ERROR` with `ECONNRESET`,
  which Linux reports when the child had not read the command; `SOCKET-SEND-ERROR`
  with `EPIPE` or `ECONNRESET`), `checkRestart()` first waits for the child to end
  with `Process::wait()` (`waitForChildEnd()`, no lock held), then restarts it and
  retries the command, as for a child that had already been reaped. A call that may
  have run does not get here (see Commands that Are Sent Again). The wait ends
  when the child ends; `ChildEndTimeout` (60s) is only a hang guard, after which
  the error is raised as before. An error after the reply has started is not
  retried this way, since the child may already have executed the command.

Debug builds add `@debug()` logs and `@assert()` checks around the restart path,
which are enabled with `qore -G`.

## Testing Hooks
The hooks are environment variables read with `getenv()` in debug mode
(`--enable-debug`); the `ENV` hash does not see `setenv()`. A child gets the
hooks that a test sets with `setenv()` in its environment.

`TS_PROXY_TEST_FORCE_RESTART_ERROR` is a test-only environment variable used to
force `restartProcessIntern()` to throw. It is used by `test/ts-proxy.qtest` to
validate that restart failures do not deadlock callers and that errors are
propagated correctly.

`TS_PROXY_TEST_STARTUP_HANG` makes the child wait, without connecting, until it
is terminated: a child that never starts, for the startup timeout test.
`TS_PROXY_TEST_RESPONSE_TIMEOUT_MS` sets the time the parent waits for any
command's answer.

`TS_PROXY_TEST_FIRST_MESSAGE_TIMEOUT_MS` and `TS_PROXY_TEST_MAX_FIRST_MESSAGES` replace the time for the first
message of a connection and the number of connections whose first message is waited for
(`test/ts-proxy-first-message.qtest`).

`TS_PROXY_TEST_FORCE_SEND_ERROR` forces the next parent socket send to fail
after startup, simulating EPIPE/SOCKET-CLOSED behavior when responding to a
command. `TS_PROXY_TEST_FORCE_SEND_ERROR_STARTUP` forces the startup `CC_STARTED`
send to fail. Both are used for negative and corner-case tests.

`TS_PROXY_TEST_RESTART_WAIT_FAST_PATHS` enables a `getInfo()` debug probe used
by `test/ts-proxy.qtest` to verify that no-restart teardown commands and
restart-owner reentry do not wait on `cond_restart`.

`TS_PROXY_TEST_COMMAND_LOOP_ERROR` makes the child raise an error that its command
loop does not handle when the command that it names arrives (ex: `GET-DYNAMIC-OPTIONS`).
`TS_PROXY_TEST_HOLD_COMMAND` makes the child hold the command that it names after
reading it, until it reads a byte from the FIFO named by
`TS_PROXY_TEST_HOLD_COMMAND_RELEASE`, so that a test can close the parent's end of the
sockets before the command is answered.
`test/ts-proxy-parent-close.qtest` uses both, and speaks the protocol of the sockets
itself to close the parent's end of them at a given point while an event function runs.

`TS_PROXY_TEST_HOLD_REPLY_RELEASE` makes the child hold the first reply after its startup once it has sent its size,
with `send_m` held, until it reads a byte from the FIFO that it names. `TS_PROXY_TEST_SIGNAL_SEND_READY` names a FIFO
that the `SIGUSR1` handler writes a byte to when it must wait for `send_m` (`w`), and when it has ended (`s`); with
`TS_PROXY_TEST_STARTUP_HOLD_RELEASE`, the child also writes a byte to it when it holds its startup before connecting
the command socket, until it reads a byte from the FIFO named by `TS_PROXY_TEST_STARTUP_HOLD_RELEASE`.
`test/ts-proxy-signal-status.qtest` uses them to send `SIGUSR1` while a reply is being sent and before the child has
started, and reads the messages as they arrive on the socket.

`TS_PROXY_TEST_HOLD_EVENT_RELEASE` names a FIFO that the event thread reads a byte from once the event function has
returned on its stop flag, before the thread ends: an event function that does not return when it is told to stop, for
which a release of the event waits. `TS_PROXY_TEST_HOLD_EVENT_READY` names a FIFO that the child writes a byte to when
it holds the event thread so, which the release has therefore reached. `test/ts-proxy-release-deadline.qtest` uses them
with real `ts-proxy` children through `JavaScriptThreadProcessPool` and `TypeScriptActionEventDataProvider` to check
that a release ends the child at its deadline and reports it, that the next command and the next event setup run in a
new child, and that a release without a deadline, or whose event function returns in time, returns without an error;
only the deadline is a time, which the test checks as a lower bound (the other waits have only a safety ceiling).

`TS_PROXY_TEST_LISTENER_HOLD` makes the parent's event listener thread hold once it has read the event of its proxy,
until it reads a byte from the FIFO that it names, and `TS_PROXY_TEST_LISTENER_READY` names a FIFO that it writes a
byte to then; `test/ts-proxy-release-deadline.qtest` releases the event meanwhile, which removes it while the listener
starts.

`TS_PROXY_TEST_HOLD_COMMAND_READY` names a FIFO that the child writes a byte to when it holds a command with
`TS_PROXY_TEST_HOLD_COMMAND`, so that a test knows that the parent has sent the command and waits for its reply.
`TS_PROXY_TEST_STATUS_CMD` makes the `SIGUSR1` handler send its message with the type that it gives instead of
`CC_STATUS`. `test/ts-proxy-status-routing.qtest` uses them with `TS_PROXY_TEST_SIGNAL_SEND_READY` to make a real
child send its status message while the parent waits for a reply and while no command runs, and a message of an
unknown type while the parent waits for a reply, and with `TS_PROXY_TEST_CLOSE_COMMAND_SOCKET=held` (below) to make
the child end after its status message, before its reply.

`TS_PROXY_TEST_CLOSE_COMMAND_SOCKET` (`read`, `unread` or `held`) makes the child close
its command socket after reading the next command, when it has arrived but
before reading it, or when a command held with `TS_PROXY_TEST_HOLD_COMMAND` is
released, and then stay running until it reads a byte from the FIFO
named by `TS_PROXY_TEST_CLOSE_COMMAND_SOCKET_RELEASE`; the parent writes that byte
when it waits for the child to end. The parent therefore always sees the end of
the socket while the child is running, which makes the race between the end of
the socket and the reaping of the child deterministic in `test/ts-proxy.qtest`.

## Child Processes Created With fork()

A proxy belongs to the process that created it (`owner_pid`), and the master listener to the process that started it
(`master_pid`). In a child process created with `fork()`, the `ts-proxy` processes, the listener threads, the
master socket and its file belong to the parent:

- the destructor of a proxy made in the parent only detaches its `Process` object (`abandonInForkedChild()`); it
  sent the parent's `ts-proxy` process the exit command, and the last one shut the parent's master socket down,
  removed its file and waited forever for the parent's master listener thread
- `shutdown()` and `stopMasterListener()` abandon the parent's master listener without acquiring the global lock,
  which a thread of the parent could have held (`abandonInheritedMaster()`)
- a command on a proxy made in the parent raises `TS-PROXY-ERROR`: it would be sent on the parent's connection
- the first proxy created in the child abandons the parent's master listener and starts one of its own
- in the child, `abandonInheritedMaster()` only gives up its reference to the socket object: the reference that the
  parent's listener thread had is never given up there, so that the object is not destroyed, which would close the
  parent's listener and remove its file (qore#10143). In a child forked by another thread before the listener thread
  has its reference, the object is destroyed

A `Process` object made in the parent is abandoned by the process module itself in the child (its I/O thread does
not exist there); with an older process module, deleting it in the child waits forever for that thread (test:
`test/ts-proxy-fork.qtest`).

## Operational Notes
- The UNIX socket path is short to avoid the ~104-byte limit.
- If the child ends before a reply arrived, a command that only reads or sets something up is sent again to a new child, at
  most `RetryCounter::MaxRestarts` times; the call of an action fails with `CHILD-PROCESS-ENDED`, or with
  `TS-ACTION-TIMEOUT` if the child does not answer in time
- A command whose reply has arrived is not sent again, also if the reply is an error, whatever its code or text is: an
  app can report an error such as `write EPIPE` for a socket of its own
- EPIPE or socket-close failures can occur when the child exits; the proxy
  treats these as restart conditions. Whether the command is sent again is decided first.
