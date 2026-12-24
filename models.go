package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// ModelFile is a model found on this computer. The page asks for its bytes by ID and never by path,
// so it can only open files from this list.
type ModelFile struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Path string `json:"path"`
	From string `json:"from"` // "ollama" or the folder
	Size int64  `json:"size"`
	// The files of a model that is cut into several, in order. The size is of all of them.
	Parts []Part `json:"parts,omitempty"`
}

type Part struct {
	ID   string `json:"id"`
	Size int64  `json:"size"`
}

var rePart = regexp.MustCompile(`^(.+)-(\d{5})-of-(\d{5})$`)

// join makes one model of name-00001-of-00003.gguf and its neighbours. The bytes are still read file by file.
// A model with a missing file stays as it is: single files.
func join(found map[string]ModelFile) []ModelFile {
	sets := map[string][]ModelFile{}
	var list []ModelFile
	for _, m := range found {
		if x := rePart.FindStringSubmatch(m.Name); x != nil && m.From != "ollama" {
			k := filepath.Dir(m.Path) + "\n" + x[1] + "\n" + x[3]
			sets[k] = append(sets[k], m)
		} else {
			list = append(list, m)
		}
	}
	for k, set := range sets {
		if n, _ := strconv.Atoi(k[len(k)-5:]); len(set) != n {
			list = append(list, set...)
			continue
		}
		sort.Slice(set, func(i, j int) bool { return set[i].Name < set[j].Name })
		one := set[0]
		one.Name, one.Size = rePart.FindStringSubmatch(one.Name)[1], 0
		for _, p := range set {
			one.Size += p.Size
			one.Parts = append(one.Parts, Part{p.ID, p.Size})
		}
		list = append(list, one)
	}
	return list
}

type library struct {
	ollama string
	extra  []string
	mu     sync.Mutex
	byID   map[string]ModelFile // single files
	whole  map[string]ModelFile // models as they are listed
}

func ollamaDir() string {
	if d := os.Getenv("OLLAMA_MODELS"); d != "" {
		return d
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".ollama", "models")
}

// folders where other programs keep .gguf files.
func (l *library) folders() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return l.extra
	}
	list := append([]string{}, l.extra...)
	for _, p := range []string{".lmstudio/models", ".cache/lm-studio/models", ".cache/huggingface/hub", ".cache/llama.cpp", "AppData/Local/llama.cpp"} {
		list = append(list, filepath.Join(home, filepath.FromSlash(p)))
	}
	return list
}

func (l *library) scan() []ModelFile {
	found := map[string]ModelFile{}
	add := func(name, path, from string) {
		st, err := os.Stat(path) // follows the links of the Hugging Face cache
		if err != nil || !st.Mode().IsRegular() || st.Size() < 32 {
			return
		}
		sum := sha256.Sum256([]byte(path))
		id := hex.EncodeToString(sum[:8])
		found[id] = ModelFile{ID: id, Name: name, Path: path, From: from, Size: st.Size()}
	}
	if l.ollama != "" {
		root := filepath.Join(l.ollama, "manifests")
		_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			rel, _ := filepath.Rel(root, p)
			if name, blob := ollamaManifest(p, filepath.ToSlash(rel)); blob != "" {
				add(name, filepath.Join(l.ollama, "blobs", blob), "ollama")
			}
			return nil
		})
	}
	for _, root := range l.folders() {
		_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if rel, _ := filepath.Rel(root, p); strings.Count(filepath.ToSlash(rel), "/") > 6 {
					return filepath.SkipDir
				}
				return nil
			}
			if strings.EqualFold(filepath.Ext(p), ".gguf") {
				add(strings.TrimSuffix(d.Name(), filepath.Ext(p)), p, root)
			}
			return nil
		})
	}
	list := append([]ModelFile{}, join(found)...)
	sort.Slice(list, func(i, j int) bool {
		if list[i].Size != list[j].Size {
			return list[i].Size > list[j].Size
		}
		return list[i].Path < list[j].Path
	})
	l.mu.Lock()
	l.byID, l.whole = found, map[string]ModelFile{}
	for _, m := range list {
		l.whole[m.ID] = m
	}
	l.mu.Unlock()
	return list
}

// ollamaManifest returns the model name and the blob file with its weights.
func ollamaManifest(path, rel string) (name, blob string) {
	b, err := os.ReadFile(path)
	var m struct {
		Layers []struct{ MediaType, Digest string }
	}
	if err != nil || json.Unmarshal(b, &m) != nil {
		return "", ""
	}
	part := strings.Split(rel, "/") // registry.ollama.ai/library/llama3.2/1b
	if len(part) < 4 {
		return "", ""
	}
	name = strings.TrimPrefix(strings.Join(part[1:len(part)-1], "/"), "library/") + ":" + part[len(part)-1]
	for _, x := range m.Layers {
		hash, ok := strings.CutPrefix(x.Digest, "sha256:")
		if _, err := hex.DecodeString(hash); ok && err == nil && x.MediaType == "application/vnd.ollama.image.model" {
			return name, "sha256-" + hash
		}
	}
	return "", ""
}

func (s *server) listModels(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(s.models.scan())
}

const maxRead = 8 << 20

// readWeights returns count pieces of len bytes, step bytes apart, one after another.
// The page unpacks them itself, the same code also works for a file opened in the browser.
func (s *server) readWeights(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	num := func(k string, def int64) int64 {
		if q.Get(k) == "" {
			return def
		}
		v, err := strconv.ParseInt(q.Get(k), 10, 64)
		if err != nil {
			return -1
		}
		return v
	}
	at, size, step, count := num("at", 0), num("len", 0), num("step", 0), num("count", 1)
	s.models.mu.Lock()
	m, ok := s.models.byID[q.Get("id")]
	s.models.mu.Unlock()
	if !ok {
		http.Error(w, "no such model", http.StatusNotFound)
		return
	}
	// Each number is checked against the file size first, so the products cannot overflow.
	if at < 0 || size <= 0 || size > maxRead || step < 0 || step > m.Size || count <= 0 || count > 4096 ||
		size*count > maxRead || at > m.Size || at+step*(count-1)+size > m.Size {
		http.Error(w, "bad range", http.StatusRequestedRangeNotSatisfiable)
		return
	}
	f, err := os.Open(m.Path)
	if err != nil {
		http.Error(w, "the file cannot be opened", http.StatusNotFound)
		return
	}
	defer f.Close()
	b := make([]byte, size*count)
	for i := int64(0); i < count; i++ {
		if _, err := f.ReadAt(b[i*size:(i+1)*size], at+i*step); err != nil {
			http.Error(w, "the file cannot be read", http.StatusInternalServerError)
			return
		}
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	_, _ = w.Write(b)
}
